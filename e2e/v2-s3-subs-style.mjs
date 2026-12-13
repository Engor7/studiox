// S3: ограничения разбивки, обратимые фильтры, стили/предпросмотр настоящим рендером, файлы и безопасные зоны.
import fs from 'node:fs'
import path from 'node:path'
import { finish, FIX, hookPng, importFile, ok, open, OUT, section } from './lib.mjs'
import { asciiVideo } from './ascii-fixtures.mjs'
const app = await open({ viewport: { width: 1512, height: 1000 }, dsf: 1 })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const init = () => ev(async () => { window.S3 = { ...await import('/src/lib/subtitles.ts'), ...await import('/src/lib/subtitleStyles.ts'), ...await import('/src/lib/subtitleFiles.ts'), ...await import('/src/render/text.ts'), ...await import('/src/lib/overlays.ts'), ...await import('/src/lib/text.ts'), ...await import('/src/lib/transform.ts') } })
await init()
section('Разбивка и исходный документ')
const data = await ev(() => {
 const T=window.S3, S=window.__editor
 const texts='Ну, сегодня мы идём в большой красивый сад, чтобы увидеть цветы и услышать птиц. А потом пойдём к морю! Ты готов? Давай ещё раз посмотрим на этот удивительный мир вместе с нашими хорошими друзьями и очень добрыми соседями прямо сейчас'.split(' ')
 const words=texts.map((text,i)=>({id:`s3w${i}`,text,t0:i*.35+(i>=15?.8:0),t1:i*.35+.25+(i>=15?.8:0),conf:1}))
 const doc={lang:'ru',model:'fixture',words,breaks:T.autoBreaks(words),source:{clipIds:[],tracks:[]}}
 window.s3doc=doc
 const cfg={...T.DEFAULT_SUB_LAYOUT,lines:1,chars:20,sentences:false}
 const small=T.withDisplay(doc,{maxWords:3,layout:cfg}),r=T.ranges(small)
 const lines=r.flatMap(([a,b])=>T.lineSplit(T.shownWords(small,a,b).map(w=>w.text),cfg))
 const long=T.withDisplay(doc,{maxWords:10,layout:{...cfg,lines:2,chars:20}})
 const pairs=T.ranges(long).map(([a,b])=>T.lineSplit(T.shownWords(long,a,b).map(w=>w.text),long.display.layout))
 const filtered=T.withDisplay(doc,{layout:{...T.DEFAULT_SUB_LAYOUT,punctuation:'commas',casing:'upper'}})
 const shown=T.shownWords(filtered,0,words.length).map(w=>w.text).join(' ')
 const fillers=T.withDisplay(doc,{layout:{...T.DEFAULT_SUB_LAYOUT,fillers:true}})
 return {n:words.length,max:Math.max(...r.map(([a,b])=>b-a)),lines,pause:small.breaks.includes(15),pairs,possible:pairs.map(ls=>{const ts=ls.join(' ').split(' ');return ts.some((_,i)=>i>0&&Math.abs(i-(ts.length-i))<=1&&ts.slice(0,i).join(' ').length<=20&&ts.slice(i).join(' ').length<=20&&!/(?:^| )(?:в|и|к|с|а|о|у|a|I)$/i.test(ts.slice(0,i).join(' ')))}),unchanged:JSON.stringify(doc.words)===JSON.stringify(filtered.words),shown,expected:texts.join(' ').replace(/[.,…—–]/g,'').toLocaleUpperCase('ru'),restored:T.shownWords(T.withDisplay(filtered,{layout:T.DEFAULT_SUB_LAYOUT}),0,words.length).map(w=>w.text).join(' ')===texts.join(' '),filler:T.shownWords(fillers,0,5).map(w=>w.text), times:T.shownWords(fillers,0,5).slice(0,1).map(w=>[w.t0,w.t1])}
})
ok(data.n>=40&&data.max<=3,'40+ слов: при лимите3 ни одна фраза не длиннее3 слов')
ok(data.lines.every(l=>l.length<=20||!l.includes(' ')),'строки не длиннее20 знаков, кроме отдельного длинного слова')
ok(data.pause,'пауза0,8с при пороге0,6 начинает новую фразу')
ok(data.pairs.every(ls=>ls.length<2||!/(?:^| )(?:в|и|к|с|а|о|у|a|I)$/i.test(ls[0])),'короткие предлоги и союзы не висят в конце строки')
ok(data.pairs.filter((ls,i)=>ls.length===2&&data.possible[i]).every(ls=>Math.abs(ls[0].split(' ').length-ls[1].split(' ').length)<=1),'две строки сбалансированы по словам, когда это возможно')
ok(data.shown===data.expected&&data.shown.includes('?')&&data.unchanged&&data.restored,'пунктуация и регистр обратимы, исходные слова не меняются')
ok(data.filler[0]==='сегодня'&&data.times[0][0]===.35&&data.times[0][1]===.6,'скрыто начальное «Ну», время следующего слова прежнее')

section('Настоящее видео, стили и мышь')
await ev(()=>{const S=window.__editor;window.__playback.pause();S.setState({clips:[],assets:{},subjects:[],selection:[],project:{...S.getState().project,width:960,height:540,quality:1,fps:30,fpsAuto:false,background:'transparent',motionBlur:false},range:null})})
await importFile(page,fs.existsSync(path.join(FIX,'s2-speech-video.mp4'))?path.join(FIX,'s2-speech-video.mp4'):asciiVideo(),1)
await ev(async()=>{
 const S=window.__editor,p=S.getState().project,v=S.getState().clips.find(c=>c.kind==='video')
 const words='Сегодня мы увидим красоту природы. Цветы и свет рядом с нами!'.split(' ').map((text,i)=>({id:`v${i}`,text,t0:i*.4,t1:i*.4+.32,conf:1}))
 const doc={...window.s3doc,words,breaks:window.S3.autoBreaks(words),source:{clipIds:[v.id],tracks:[v.track]}}
 const out=window.S3.addSubtitleFolder(S.getState().clips,doc,[v],p)
 S.setState({clips:out.clips,selection:[out.id],time:.9,rowView:{},subtitlePreview:null});window.s3id=out.id;window.__history.resetHistory();window.__playback.seek(.9)
})
await page.locator('[data-sub-styles]').click()
await page.waitForFunction(()=>{const c=document.querySelector('[data-sub-style="classic"] canvas');return c&&c.width===360})
ok(await page.locator('[data-sub-style]').count()===24,'библиотека 24 стилей в семи группах')
const before=await ev(()=>JSON.stringify(window.__editor.getState().clips))
await page.locator('[data-sub-style="background"]').hover()
await page.waitForFunction(()=>!!window.__editor.getState().subtitlePreview)
await page.waitForTimeout(250)
ok(await ev(b=>JSON.stringify(window.__editor.getState().clips)===b,before),'наведение меняет только просмотр: проект до байта прежний')
await page.waitForFunction(() => [...document.querySelectorAll('[data-sub-style] canvas')].every(c => c.width === 360))
await shot('v2-s3-library')
await page.locator('[data-sub-style-scroll]').evaluate(el=>el.scrollTop=el.scrollHeight)
await shot('v2-s3-library-bottom')
ok(await page.locator('[data-sub-style-scroll]').evaluate(el=>el.scrollTop>0),'библиотека прокручивается до нижних карточек')
await page.locator('[data-sub-style-group="Подсветка"]').click()
ok(await page.locator('[data-sub-style]').count()===3,'группа «Подсветка» показывает три своих стиля')
await page.locator('[data-sub-style-group="Все"]').click()
await page.locator('[data-sub-style="background"]').click()
const applied=await ev(()=>{const s=window.__editor.getState(),g=s.clips.find(c=>c.id===window.s3id),kids=s.clips.filter(c=>c.parent===g.id);return kids.every(c=>c.subtitleMode==='highlight'&&c.props.wordBackground.v===1&&c.props.wordTransition.v===2)&&g.subtitles.display.appearance.fontFamily==='Montserrat'})
ok(applied,'клик «Подложка» применяет режим, подложку и «Едет» всем фразам')
await ev(()=>window.__history.undo())
ok(await ev(b=>JSON.stringify(window.__editor.getState().clips)===b,before),'весь стиль отменяется одним шагом')
await page.locator('[data-sub-styles]').click()
await page.locator('[data-sub-style-group="Пары"]').click()
ok(await page.locator('[data-sub-style]').count()===6,'шесть пар шрифтов в библиотеке субтитров')
await page.locator('[data-sub-style="diary"]').click()
const paired=await ev(()=>window.__editor.getState().clips.filter(c=>c.parent===window.s3id))
ok(paired.length>0&&paired.every(c=>c.accent?.fontFamily==='Caveat'&&c.props.accentGap.v===0.043&&(c.words.length<2||c.text.includes('\n'))),'подпись и просвет применены ко всем фразам, много слов — две строки')
await ev(()=>window.__history.undo())
ok(await ev(b=>JSON.stringify(window.__editor.getState().clips)===b,before),'отмена пары возвращает все фразы и времена')
await ev(()=>window.__subEditor.openFolder(window.s3id))
await page.locator('[data-subtitles] [role=tablist]').getByRole('button',{name:'Вид',exact:true}).click()
ok(await page.locator('[data-sub-view]').count()===1,'в окне вкладки «Текст» и «Вид»')
await page.locator('[data-sub-view]').getByRole('button',{name:'Разбивка',exact:true}).click()
await page.locator('[data-sub-lines]').selectOption('1')
await page.locator('[data-sub-punctuation]').selectOption('commas')
await page.locator('[data-sub-casing]').selectOption('upper')
await page.locator('[data-sub-view]').getByRole('button',{name:'Вид',exact:true}).click()
await page.locator('[data-sub-font] [data-font-trigger]').click()
await page.locator('[data-font-search]').fill('Manrope')
await page.locator('[data-font-key="builtin:Manrope"]').click()
await page.locator('[data-sub-weight]').selectOption('700')
await page.locator('[data-sub-view]').getByRole('button',{name:'Положение',exact:true}).click()
await page.locator('[data-sub-edge]').selectOption('center')
await page.locator('[data-sub-zone]').selectOption('reels')
const draft=await ev(()=>window.__subEditor.useSubEditor.getState().doc)
ok(draft.display.layout.lines===1&&draft.display.layout.casing==='upper'&&draft.display.appearance.fontFamily==='Manrope'&&draft.display.placement.edge==='center','мышью настроены разбивка, знаки, регистр, вид и положение')
ok(await ev(b=>JSON.stringify(window.__editor.getState().clips)===b,before),'настройки окна остаются черновиком до «Готово»')
await shot('v2-s3-window-view')
await page.locator('[data-sub-view] [data-sub-styles]').click()
const draftSnapshot=await ev(()=>JSON.stringify(window.__subEditor.useSubEditor.getState().doc))
await page.locator('[data-sub-style="background"]').hover()
await page.waitForFunction(()=>window.__subEditor.useSubEditor.getState().preview?.doc.display.mode==='highlight')
ok(await ev(b=>JSON.stringify(window.__subEditor.useSubEditor.getState().doc)===b,draftSnapshot),'наведение в окне сохраняет и проект, и сам черновик')
await page.locator('[data-sub-style-name]').fill('Мой стиль S3')
await page.locator('[data-sub-style-save]').click()
ok(await page.locator('[data-sub-style-group="Свои"]').getAttribute('aria-selected')==='true','свой стиль сохранён в настройках')
await page.getByRole('button',{name:'Закрыть стили',exact:true}).click()
await page.locator('[data-sub-done]').click()
await ev(()=>window.__persist.flush())
const savedDoc=await ev(()=>window.s3doc)
await page.reload();await page.waitForFunction(()=>!!window.__editor&&window.__editor.getState().clips.some(c=>c.subtitles));await init()
await ev(doc=>{window.s3doc=doc},savedDoc)
await ev(()=>{window.s3id=window.__editor.getState().clips.find(c=>c.subtitles).id;window.__editor.getState().select(window.s3id)})
await page.locator('[data-sub-styles]').click()
await page.locator('[data-sub-style-group="Свои"]').click()
ok(await page.locator('[data-sub-style]').count()===1&&await page.locator('[data-sub-style]').innerText().then(t=>t.includes('Мой стиль S3')),'свой стиль доступен после перезагрузки')
await page.locator('[data-sub-style]').click()
ok(await ev(()=>window.__editor.getState().clips.filter(c=>c.words).every(c=>c.fontFamily==='Manrope'&&c.fontWeight===700)),'свой стиль применяется после перезагрузки')

section('Новые настройки в проекте')
const lifecycle=await ev(async()=>{
 const S=window.__editor,T=window.S3,g=S.getState().clips.find(c=>c.id===window.s3id),originalWords=JSON.stringify(g.subtitles.words)
 const first=S.getState().clips.find(c=>c.parent===g.id),moved={...first.props.position,v:[first.props.position.v[0]+17,first.props.position.v[1]-23,0]}
 S.getState().updateClip(first.id,{props:{...first.props,position:moved}})
 window.__subEditor.changeSubtitleDisplay(g.id,{maxWords:3})
 const personal=S.getState().clips.find(c=>c.id===first.id)?.props.position.v
 const fontSize={v:30,keys:[{id:'s3k0',f:0,v:30,ease:{kind:'linear'}},{id:'s3k1',f:30,v:45,ease:{kind:'linear'}}]}
 window.__subEditor.changeSubtitleDisplay(g.id,{props:{...T.displayOf(S.getState().clips.find(c=>c.id===g.id).subtitles).props,fontSize}})
 const kids=S.getState().clips.filter(c=>c.parent===g.id),ids=kids.flatMap(c=>c.props.fontSize.keys.map(k=>k.id))
 const keys=kids.every(c=>c.props.fontSize.keys.length===2&&c.props.fontSize.keys[1].f-c.animIn===30)&&new Set(ids).size===ids.length
 const stableWords=JSON.stringify(S.getState().clips.find(c=>c.id===g.id).subtitles.words)===originalWords
 const png=await window.__frame.framePng(28),canonical=o=>JSON.stringify(o,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v),before=canonical(S.getState().clips.find(c=>c.id===g.id).subtitles)
 const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('e2e-s3',{create:true});await window.__folder.saveTo(dir);await window.__folder.openFrom(dir)
 const folder=before===canonical(S.getState().clips.find(c=>c.id===g.id).subtitles)&&png===await window.__frame.framePng(28)
 S.getState().setFps(25)
 const now=S.getState().clips.find(c=>c.id===g.id),retimed=now.subtitles.display.props.fontSize.keys[1].f===25&&S.getState().clips.filter(c=>c.parent===g.id).every(c=>c.props.fontSize.keys[1].f-c.animIn===25)
 const copied=window.__edit.duplicateClip(g.id),clone=S.getState().clips.find(c=>c.id===copied),copy=canonical(clone.subtitles)===canonical(now.subtitles)
 window.__subEditor.changeSubtitleDisplay(copied,{layout:{...T.layoutOf(clone.subtitles),casing:'lower'}})
 const independent=S.getState().clips.find(c=>c.id===g.id).subtitles.display.layout.casing==='upper'
 return{personal,expected:moved.v,keys,stableWords,folder,retimed,copy,independent}
})
ok(JSON.stringify(lifecycle.personal)===JSON.stringify(lifecycle.expected),'перестройка сохраняет ручное положение фразы с тем же первым словом')
ok(lifecycle.keys,'ключи размера копируются всем фразам с независимыми id и временем от начала фразы')
ok(lifecycle.stableWords,'правки вида, разбивки и личного положения не перезаписывают исходные знаки и регистр')
ok(lifecycle.folder,'настоящая папка проекта: документ S3 и кадр восстановлены до байта')
ok(lifecycle.retimed,'смена30→25 к/с переводит ключи размера шаблона и фраз:30→25')
ok(lifecycle.copy&&lifecycle.independent,'копия папки сохраняет стиль и правится независимо')
const filteredEdit=await ev(()=>{
 const T=window.S3,S=window.__editor,p=S.getState().project,g=window.__project.newGroupClip(p,0,{id:'filter',track:'filter',duration:4}),doc=T.withDisplay({...window.s3doc,words:window.s3doc.words.slice(0,5),breaks:[0]},{layout:{...T.DEFAULT_SUB_LAYOUT,punctuation:'none',casing:'upper',fillers:true}}),before=T.layoutFolder([g],g.id,doc,p),kid=before.find(c=>c.words),after=T.syncSubtitles(before,before.map(c=>c.id===kid.id?{...c,text:c.text.replace('СЕГОДНЯ','ЗАВТРА')}:c),p),words=after.find(c=>c.id===g.id).subtitles.words
 return{words:words.map(w=>w.text),times:words.map(w=>[w.t0,w.t1]),old:doc.words.map(w=>[w.t0,w.t1])}
})
ok(filteredEdit.words[0]==='Ну,'&&filteredEdit.words[1]==='ЗАВТРА'&&filteredEdit.words[2]==='мы'&&JSON.stringify(filteredEdit.times)===JSON.stringify(filteredEdit.old),'правка показанного слова сохраняет скрытое «Ну,», исходный регистр соседей и все времена')

// При сокращении слова перенос исчезает: ввод по буквам всё равно не теряет курсор.
await ev(()=>{const S=window.__editor,T=window.S3,p=S.getState().project,g=window.__project.newGroupClip(p,0,{id:'typing',track:'typing',duration:4}),words='Ветер был сильный, волны разбивались'.split(' ').map((text,i)=>({id:`type${i}`,text,t0:i*.4,t1:i*.4+.3,conf:1})),doc=T.withDisplay({lang:'ru',model:'test',words,breaks:[0],source:{clipIds:[],tracks:[]}},{layout:{...T.DEFAULT_SUB_LAYOUT}}),clips=T.layoutFolder([g],g.id,doc,p);S.setState({clips,selection:[clips.find(c=>c.words).id],time:0})})
const area=page.locator('textarea[placeholder="Текст"]'),box=await area.boundingBox()
await page.mouse.dblclick(box.x+14,box.y+16);await page.keyboard.type('Ура');await page.waitForTimeout(300)
ok(await ev(()=>window.__editor.getState().clips.find(c=>c.subtitles).subtitles.words[0].text==='Ура'),'сокращение слова в инспекторе не переставляет курсор: все три буквы «Ура» записаны')

section('Положение, файлы, превью')
const geometry=await ev(async()=>{
 const S=window.__editor,T=window.S3,p={...S.getState().project,width:1080,height:1920,quality:1},g=window.__project.newGroupClip(p,0,{id:'geom',track:'geom',duration:3})
 const doc={...window.s3doc,words:window.s3doc.words.slice(0,5),breaks:[0]}
 const d=T.styledDoc(doc,T.subtitleStyles(p).find(s=>s.id==='background')),clips=T.layoutFolder([g],g.id,d,p),c=clips.find(c=>c.words),m=T.measureText(c,T.textParams(c,0,30)),bottom=T.applyMat4(T.worldMat4(clips,c,0,30,p),0,m.h/2,0)[1]
 window.geom={project:p,clips,assets:{},subjects:[],time:.5}
 S.setState({...window.geom,selection:[],time:.5,range:null})
 const frame=await window.__frame.framePixels(15), find=(d,W,H)=>{let y=0,x0=W,x1=0;for(let j=0;j<H;j++)for(let x=0;x<W;x++){const i=((H-1-j)*W+x)*4;if(d[i+3]>250){y=Math.max(y,j);x0=Math.min(x0,x);x1=Math.max(x1,x)}}return{y,x0,x1}}
 const lo=find(frame.data,frame.W,frame.H)
 S.getState().setProject({quality:2})
 const hi=await window.__frame.framePixels(15)
 return{bottom,safe:1920*(1-T.SAFE_MARGINS.reels[3]),lo,hi:find(hi.data,hi.W,hi.H),W:hi.W,H:hi.H}
})
ok(Math.abs(geometry.bottom-geometry.safe)<=1,'1080×1920: низ рамки ровно над нижней безопасной границей Reels ±1px')
ok(geometry.W===2160&&geometry.H===3840&&Math.abs(geometry.hi.y/2-geometry.lo.y)<=1&&Math.abs(geometry.hi.x0/2-geometry.lo.x0)<=1,'4K: положение и размер в тех же долях кадра ±1 логический px')
const files=await ev(()=>{
 const T=window.S3,doc=T.withDisplay({...window.s3doc,words:window.s3doc.words.slice(0,12),breaks:[0,5,10]},{layout:{...T.DEFAULT_SUB_LAYOUT,punctuation:'commas',casing:'upper'}}),srt=T.subtitleFile(doc,1.2,30),back=T.parseSrt(srt,1.2),again=T.subtitleFile(back,1.2,30),vtt=T.subtitleFile(doc,1.2,30,true)
 const imported=T.parseSrt('1\n00:00:01,123 --> 00:00:03,789\n'+doc.words.map(w=>w.text).join(' '),0,T.withDisplay(doc,{mode:'phrase',maxWords:3})),long=T.subtitleFile(imported,0,30)
 return{srt,again,vtt,long,approx:back.approximate,invalid:(()=>{try{T.parseSrt('bad');return false}catch{return true}})()}
})
ok(files.srt===files.again&&files.approx&&files.long.split('-->').length===2&&files.long.includes('00:00:01,123 --> 00:00:03,789'),'SRT → документ → SRT: текст и время до1мс совпадают; длинная импортированная фраза и её точные границы сохранены')
ok(/^1\n\d\d:\d\d:\d\d,\d{3} --> \d\d:\d\d:\d\d,\d{3}\n/.test(files.srt)&&files.srt.includes('\n\n2\n')&&files.vtt.startsWith('WEBVTT\n\n1\n')&&!files.vtt.includes(','),'SRT/VTT соответствуют формату времени и разделителей')
ok(files.invalid,'неверный SRT отвергается с объяснением')

section('Плашка и жизненный цикл')
const plate=await ev(async()=>{
 const S=window.__editor,p={...S.getState().project,width:480,height:270,quality:1},c=window.__project.newTextClip(p,0,{id:'plate',text:'ПЛАШКА',track:'plate',duration:1,effects:[{id:'p',type:'subtitlePlate',enabled:true}]},{position:[240,135,0],fontSize:40,textColor:[1,1,1,0],strokeWidth:0,'fx:subtitlePlate:p.color':[.2,.4,.8,.5],'fx:subtitlePlate:p.radius':0,'fx:subtitlePlate:p.padX':10,'fx:subtitlePlate:p.padY':10})
 Object.assign(c.props,Object.fromEntries(Object.entries({'fx:subtitlePlate:p.color':[.2,.4,.8,.5],'fx:subtitlePlate:p.radius':0,'fx:subtitlePlate:p.padX':10,'fx:subtitlePlate:p.padY':10}).map(([path,v])=>[path,{v,keys:[]}])))
 S.setState({project:p,clips:[c],assets:{},selection:[],range:null})
 const a=await window.__frame.framePixels(0),i=((a.H-1-135)*a.W+240)*4,pixel=Array.from(a.data.slice(i,i+4))
 const zero={...c,props:{...c.props,'fx:subtitlePlate:p.color':{v:[.2,.4,.8,0],keys:[]}}};S.setState({clips:[zero]});const z=(await window.__frame.framePixels(0)).data.slice();S.setState({clips:[{...zero,effects:[]}]});const off=(await window.__frame.framePixels(0)).data;let diff=0;for(let i=0;i<z.length;i++)diff+=z[i]!==off[i]
 S.setState({clips:[{...zero,props:{...zero.props,'fx:subtitlePlate:p.color':{v:[.2,.4,.8,.001],keys:[]}}}]});const tiny=(await window.__frame.framePixels(0)).data;let signal=0;for(let i=3;i<tiny.length;i+=4)signal+=tiny[i]
 return{pixel,diff,signal}
})
// GL хранит премультиплированный цвет: rgb = color × alpha.
ok(plate.pixel.every((v,i)=>Math.abs(v-[25.5,51,102,127.5][i])<=1),'плашка: RGBA по формуле цвета и альфы ±1 уровень')
ok(plate.diff===0&&plate.signal>0,'нулевая альфа нейтральна до байта;0,1% проходит через шейдер')

// Визуальные кадры на настоящем видео: оба формата, все 24 стилей.
await ev(()=>{const S=window.__editor;S.setState({project:{...S.getState().project,width:960,height:540,quality:1},clips:[],assets:{},selection:[]})})
await importFile(page,fs.existsSync(path.join(FIX,'s2-speech-video.mp4'))?path.join(FIX,'s2-speech-video.mp4'):asciiVideo(),1)
await ev(()=>{const S=window.__editor,v=S.getState().clips.find(c=>c.kind==='video'),words='Красота природы рядом с нами!'.split(' ').map((text,i)=>({id:`shot${i}`,text,t0:i*.5,t1:i*.5+.4,conf:1})),doc={...window.s3doc,words,breaks:[0],source:{clipIds:[v.id],tracks:[v.track]}};window.s3source=structuredClone({clips:S.getState().clips,doc});window.s3asset=v.assetId})
// Сопоставляем настоящий canvas окна с кадром экспортёра до кодирования при том же размере.
const previewMatches=[]
for(const style of ['classic','background','plate','diary']){
 await ev(async id=>{const proto=Object.getPrototypeOf(window.__comp);if(!window.s3orig){window.s3orig=proto.render;proto.render=function(sc){const r=window.s3orig.call(this,sc);if(this.canvas===document.querySelector('[data-sub-overlay]')){const d=new Uint8Array(sc.W*sc.H*4);this.gl.bindFramebuffer(this.gl.FRAMEBUFFER,null);this.gl.readPixels(0,0,sc.W,sc.H,this.gl.RGBA,this.gl.UNSIGNED_BYTE,d);this.three.resetState();window.s3ui={d,sc}}return r}}window.s3ui=null;const S=window.__editor;S.setState({project:{...S.getState().project,width:480,height:270,quality:1},previewQuality:1});const p=S.getState().project,sources=window.s3source.clips.map(c=>({...c,duration:3,props:{...c.props,position:{v:[p.width/2,p.height/2,0],keys:[]}}})),doc=window.S3.styledDoc(window.s3source.doc,window.S3.subtitleStyles(p).find(s=>s.id===id)),out=window.S3.addSubtitleFolder(sources,doc,[sources.find(c=>c.kind==='video')],p);await window.S3.ensureFonts(out.clips);S.setState({clips:out.clips,selection:[out.id],time:.95});window.s3id=out.id;window.__subEditor.openFolder(out.id);window.__subEditor.seekSub(28/30)},style)
 await page.waitForFunction(()=>{const c=document.querySelector('[data-sub-overlay]');return c?.width===480&&c?.height===270})
 await page.waitForTimeout(300)
 const same=await ev(async()=>{
  const a=window.s3ui.d.slice()
  const s=window.__editor.getState(),proto=Object.getPrototypeOf(window.__comp),orig=proto.render;let b=null
  proto.render=function(sc){const out=orig.call(this,sc);if(this.canvas instanceof OffscreenCanvas&&sc.W===480&&sc.H===270){b=new Uint8Array(a.length);this.gl.bindFramebuffer(this.gl.FRAMEBUFFER,null);this.gl.readPixels(0,0,480,270,this.gl.RGBA,this.gl.UNSIGNED_BYTE,b);this.three.resetState()}return out}
  try{await window.__exporter.startExport({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,format:'mp4',audio:false,range:{a:28/30,b:29/30},supersample:false,onProgress:()=>{}}).promise}finally{proto.render=orig}
  if(!b)return -1;let diff=0,max=0;for(let i=0;i<a.length;i++){diff+=a[i]!==b[i];max=Math.max(max,Math.abs(a[i]-b[i]))}return{diff,max,pixel:Array.from(a.slice(0,8)),other:Array.from(b.slice(0,8))}
 })
 previewMatches.push(same)
 await page.locator('[data-subtitles] [title="Закрыть (Esc)"]').click()
}
await ev(()=>{if(window.s3orig){Object.getPrototypeOf(window.__comp).render=window.s3orig;window.s3orig=null}})
ok(previewMatches.every(n=>n.diff===0),`canvas окна равен экспорту на четырёх стилях до байта: ${JSON.stringify(previewMatches)}`)

for(const vertical of [false,true]){
 const ids=await ev(vertical=>{const S=window.__editor;S.getState().setProject({width:vertical?540:960,height:vertical?960:540,quality:1});return window.S3.subtitleStyles(S.getState().project).map(s=>s.id)},vertical)
 for(const id of ids){
  await ev(async id=>{const S=window.__editor,p=S.getState().project,doc=window.S3.styledDoc(window.s3source.doc,window.S3.subtitleStyles(p).find(s=>s.id===id)),sources=window.s3source.clips.map(c=>{const a=S.getState().assets[c.assetId],k=window.__project.coverScale(a,p);return{...c,props:{...c.props,position:{v:[p.width/2,p.height/2,0],keys:[]},scale:{v:[k,k,1],keys:[]}}}}),out=window.S3.addSubtitleFolder(sources,doc,[sources.find(c=>c.kind==='video')],p);await window.S3.ensureFonts(out.clips);S.setState({clips:out.clips,selection:[out.id],time:.95});window.s3id=out.id},id)
  await hookPng(page,28,path.join(OUT,`v2-s3-${vertical?'vertical':'wide'}-${id}.png`))
 }
}
ok(['wide','vertical'].every(format=>['classic','clean','serif','reels','bold','poster','background','karaoke','mint','plate','paper','cobalt','one','pulse','soft-word','neon','sunset','shadow','diary','cover','coast','film','sport','vinyl'].every(id=>fs.statSync(path.join(OUT,`v2-s3-${format}-${id}.png`)).size>1000)),'сохранены 48 кадров настоящего видео: все стили в двух форматах')
await ev(()=>{const S=window.__editor;S.setState({overlay:{...S.getState().overlay,enabled:true,safeOn:true,zone:'reels'}});window.__subEditor.openFolder(window.s3id);window.__subEditor.seekSub(.95)})
await page.locator('[data-subtitles] [role=tablist]').getByRole('button',{name:'Вид',exact:true}).click()
await shot('v2-s3-safe-window')
ok(await page.locator('[data-sub-safe] rect').count()===1,'безопасные зоны включены в превью окна')
await page.locator('[data-subtitles] [role=tablist]').getByRole('button',{name:'Текст',exact:true}).click()
await page.getByRole('button',{name:'SRT / VTT',exact:true}).click()
const [download]=await Promise.all([page.waitForEvent('download'),page.locator('[data-sub-srt]').click()])
const file=path.join(OUT,'v2-s3-roundtrip.srt');await download.saveAs(file)
await page.locator('[data-sub-srt-input]').setInputFiles(file)
await page.waitForFunction(()=>window.__subEditor.useSubEditor.getState().doc?.approximate||!!document.querySelector('[data-sub-file-error]'))
ok(await page.locator('[data-sub-approximate]').count()===1&&fs.readFileSync(file,'utf8').includes('-->'),'SRT скачан и загружен настоящими браузерными API')
await page.locator('[data-subtitles] [title="Закрыть (Esc)"]').click()
ok(errors.length===0,`нет ошибок в консоли: ${errors.length}`)
await app.close();finish()
