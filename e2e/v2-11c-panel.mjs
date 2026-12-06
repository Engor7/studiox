// Этап 11c: реальная геометрия строк и жесты мыши, включая потерю захвата под нагрузкой.
import fs from 'node:fs'
import path from 'node:path'
import { finish, fixtures, importFile, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const select = id => ev(id => window.__editor.getState().setSelection([id]), id)
const reset = () => ev(() => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], assets: {}, subjects: [], selection: [], rowView: {}, sectionOpen: {}, keySelection: new Set(), range: null, fxEdit: null, maskSel: null, graphOpen: false, animPreview: null })
  window.__editor.getState().setProject({ width: 1920, height: 1080, quality: 2, fps: 30, background: '#111820', motionBlur: false })
  window.__playback.seek(0)
})
const create = kind => ev(kind => {
  const S = window.__editor, P = S.getState().project
  const c = kind === 'light' ? window.__project.newLightClip(P, 0, 'point') : window.__project[`new${kind[0].toUpperCase()+kind.slice(1)}Clip`](P, 0, { duration: 4, ...(kind === 'text' ? { text: 'Панель', fontFamily: 'Arial' } : {}) })
  S.getState().addClip(c); S.getState().setSelection([c.id]); return c.id
}, kind)
const value = (id, prop, axis = null) => ev(({id,prop,axis}) => {const v=window.__editor.getState().clips.find(c=>c.id===id).props[prop].v;return axis===null?v:v[axis]}, {id,prop,axis})
const field = (prop, axis=0) => page.locator(`:is(aside, [data-effects-panel]) [data-prop="${prop}"] [data-numfield]`).nth(axis)
const atField = async locator => {await locator.scrollIntoViewIfNeeded(); const b=await locator.boundingBox(); return {x:b.x+b.width/2,y:b.y+b.height/2}}
const panelShot = async name => {await page.locator('aside').screenshot({path:path.join(OUT,`v2-11c-${name}.png`)})}
const expand = async (scope='aside') => {
  for(let n=0;n<5;n++) {
    const buttons=page.locator(`${scope} [data-disclosure] > button[aria-expanded="false"], ${scope} [data-paint-expand][aria-expanded="false"]`)
    if(!await buttons.count()) break
    for(const b of await buttons.all()) if(await b.isVisible()) await b.click()
  }
}
// Проверяем не только размеры строк, но и иерархию: стрелка родителя левее дочерних контролов, поле под подписью.
const geometry = (scope='aside') => page.locator(scope).evaluate(root => {
  const rows=[], gaps=[], lines=[], selects=[], overflow=[]
  for(const row of root.querySelectorAll('.prop-row')) {
    const r=row.getBoundingClientRect();if(!r.height)continue
    const label=row.querySelector(':scope > [data-prop-label]'), v=row.querySelector(':scope > [data-prop-value]')
    // С 2026-12-06: в разделах со свойствами (data-label-column) обычные поля и названия раскрытий — в колонке подписей свойств (39 px), в остальных от края.
    // Начало текста — с учётом отступа подписи
    if(label) {const l=label.getBoundingClientRect(), x=l.x+parseFloat(getComputedStyle(label).paddingLeft), plain=row.matches('[data-field-row],[data-field-heading]'), offset=plain?(row.dataset.fieldAlign==='property'||row.closest('[data-label-column]')?39:0):row.matches('[data-paint-row]')?20:39;if(Math.abs(x-r.x-offset)>.5)rows.push([label.textContent,'label',x-r.x,offset])}
    if(v && Math.abs(v.getBoundingClientRect().right-r.right)>1)rows.push([label?.textContent,'right',v.getBoundingClientRect().right-r.right])
    const timer=row.matches('[data-prop]')?row.querySelector(':scope > button:first-child > svg'):null, wave=row.querySelector(':scope > .prop-slot > button > svg')
    if(timer&&wave&&label) {const a=timer.getBoundingClientRect(), b=wave.getBoundingClientRect(), c=label.getBoundingClientRect();if(Math.abs((b.left-a.right)-(c.left-b.right))>1 || a.width!==13 || a.height!==13 || b.width!==11 || b.height!==9 || Math.abs((a.top+a.height/2)-(b.top+b.height/2))>.5)gaps.push([label.textContent,b.left-a.right,c.left-b.right,a.height,b.height])}
  }
  for(const d of root.querySelectorAll('[data-disclosure]')) {
    const content=d.querySelector(':scope > [data-disclosure-content]'), arrow=d.querySelector('[data-disclosure-arrow]');if(!content||!arrow)continue
    // Плоская группа (вкладка «Анимации»): название от края, стрелка справа, без линии и отступа
    if(d.hasAttribute('data-disclosure-flat')){const h=d.firstElementChild.getBoundingClientRect(), t=d.querySelector('[data-prop-label]').getBoundingClientRect(), a=arrow.getBoundingClientRect(), r=content.getBoundingClientRect();if(Math.abs(t.left-h.left)>.5||Math.abs(a.right-h.right)>1||Math.abs(r.left-h.left)>.5||getComputedStyle(content).borderLeftWidth!=='0px')lines.push([d.dataset.disclosure,'flat group',t.left-h.left,a.right-h.right,r.left-h.left]);continue}
    const r=content.getBoundingClientRect(), h=d.firstElementChild, head=h.getBoundingClientRect(), style=getComputedStyle(content)
    const padding=12
    const title=h.querySelector('[data-prop-label]'), a=arrow.getBoundingClientRect()
    if(style.borderLeftWidth!=='1px'||Math.abs(r.left+.5-(head.left+7.5))>.5||parseFloat(style.paddingLeft)!==padding||Math.abs(r.top-head.bottom)>.5||Math.abs(r.bottom-d.getBoundingClientRect().bottom)>.5)lines.push([d.dataset.disclosure,'line',r.x,head.left+7.5,style.paddingLeft])
    {
      if(Math.abs(a.left+a.width/2-(head.left+7.5))>.5)lines.push([d.dataset.disclosure,'parent arrow'])
      const start=r.left+1+padding
      // Название — в колонке подписей свойств: за стрелкой и пустым слотом волны
      if(title&&Math.abs(title.getBoundingClientRect().left-head.left-39)>.5)lines.push([d.dataset.disclosure,'title must stand in label column',title.getBoundingClientRect().left-head.left])
      for(const widget of content.querySelectorAll(':scope > [data-select]'))if(Math.abs(widget.getBoundingClientRect().left-start)>.5)lines.push([d.dataset.disclosure,'full width field'])
      for(const row of content.querySelectorAll('[data-prop] > button:first-child > svg'))if(row.closest('[data-disclosure]')===d&&row.getBoundingClientRect().left<start)lines.push([d.dataset.disclosure,'child left of parent'])
    }

  }
  for(const s of root.querySelectorAll('select')) {
    const p=s.closest('[data-select]'), a=p?.querySelector('svg'), r=s.getBoundingClientRect();if(!r.height)continue
    const st=getComputedStyle(s), ar=a?.getBoundingClientRect()
    if(!p||!ar||st.appearance!=='none'||r.height!==24||Math.abs(r.right-ar.right-6)>1)selects.push([s.getAttribute('aria-label'),st.appearance,r.height,ar&&r.right-ar.right])
  }
  for(const row of root.querySelectorAll('[data-matte-row] [data-field-row], [data-parent-field] [data-field-row]')){
    const label=row.querySelector('[data-prop-label]')
    // Слотов секундомера у поля нет; подпись в колонке подписей, если раздел со свойствами (Родитель в «Трансформе»), иначе от края («По слою» в «Масках»)
    const x=label&&label.getBoundingClientRect().left+parseFloat(getComputedStyle(label).paddingLeft), want=row.closest('[data-label-column]')?39:0
    if(!label||row.querySelector('.prop-slot')||Math.abs(x-row.getBoundingClientRect().left-want)>.5)rows.push(['static field: label column only among properties',label?.textContent,x-row.getBoundingClientRect().left,want])
  }
  for(const hint of root.querySelectorAll('[data-field-hint]')){
    const label=hint.parentElement.querySelector('[data-prop-label]')
    if(label&&Math.abs(hint.getBoundingClientRect().left-label.getBoundingClientRect().left)>.5)rows.push(['hint not under its label'])
  }
  for(const details of root.querySelectorAll('[data-paint-details]')){
    const labels=[...details.querySelectorAll('[data-prop-label]')]
    const parent=details.closest('[data-paint]').querySelector('[data-paint-row] > [data-prop-label]').getBoundingClientRect()
    for(const label of labels){
      if(Math.abs(label.getBoundingClientRect().left-parent.left-39)>.5)rows.push(['paint caption must nest by common disclosure inset',label.textContent,label.getBoundingClientRect().left-parent.left,39])
    }
    if(details.querySelector('[class*="-ml-"]'))rows.push(['paint content has a negative margin'])
    const bar=details.querySelector('[data-gradient-bar]'), track=bar?.querySelector('[data-gradient-track]')
    if(bar&&track){
      const a=bar.getBoundingClientRect(),b=track.getBoundingClientRect(),r=details.getBoundingClientRect()
      const stops=[...track.querySelectorAll('[data-paint-stop]')].map(el=>el.getBoundingClientRect())
      if(Math.abs(b.left-r.left)>.5||Math.abs(b.right-r.right)>.5)rows.push(['gradient must span entire details width',b.left-r.left,b.right-r.right])
      if(stops.some(s=>s.left<b.left-.5||s.right>b.right+.5))rows.push(['gradient handles must stay inside the track width'])
      if(stops.some(s=>Math.abs(s.top-b.bottom-4)>.5))rows.push(['gradient handles must be separated from track by 4 px'])
      if(Math.abs(b.top-a.top-12)>.5||Math.abs(a.bottom-Math.max(b.bottom,...stops.map(s=>s.bottom))-10)>.5)rows.push(['gradient vertical spacing',b.top-a.top,a.bottom-Math.max(...stops.map(s=>s.bottom))])
    }
  }
  for(const trigger of root.querySelectorAll('[data-color-trigger]')){
    const style=getComputedStyle(trigger)
    if(style.paddingLeft!=='6px'||style.paddingRight!=='6px')rows.push(['color hover padding',style.paddingLeft,style.paddingRight])
  }
  for(const b of root.querySelectorAll('[data-motion-preset]')){const r=b.getBoundingClientRect(),p=root.getBoundingClientRect();if(r.left<p.left-1||r.right>p.right+1)overflow.push(b.textContent)}
  return {rows,gaps,lines,selects,overflow,count:root.querySelectorAll('.prop-row').length,arrows:[...root.querySelectorAll('[data-select] > svg')].map(a=>getComputedStyle(a).color)}
})
const cdp=await page.context().newCDPSession(page)
const mouse = (type,x,y,buttons) => cdp.send('Input.dispatchMouseEvent',{type,x,y,buttons,button:type==='mouseMoved'?(buttons?'left':'none'):'left',...(type==='mouseMoved'?{}:{clickCount:1})})
const burst = async (x,y,dx,buttons=1) => {const pending=[];for(let n=1;n<=40;n++){pending.push(mouse('mouseMoved',x+dx*n/40,y,buttons));await new Promise(r=>setTimeout(r,8))}await Promise.all(pending)}

try {
section('Все виды слоёв: подписи, край, раскрытия и списки')
await reset()
const ids={}
for(const kind of ['shape','text','adjust','light','null','group']) ids[kind]=await create(kind)
await importFile(page,fixtures().image,7); ids.image=await ev(()=>window.__editor.getState().clips.at(-1).id)
await importFile(page,fixtures().video,8); ids.video=await ev(()=>window.__editor.getState().clips.at(-1).id)
for(const [kind,id] of Object.entries(ids)) {
  await select(id)
  if(kind==='adjust')await ev(async id=>(await import('/src/lib/maskEdit.ts')).setAdjustArea(id,true),id)
  if(kind==='shape')await ev(async id=>{
    window.__layerMasks.addMask(id,'rect',{w:540,h:300})
    const S=window.__editor,c=S.getState().clips.find(c=>c.id===id)
    S.getState().updateClip(id,{props:{...c.props,fill:{v:[1,100/255,139/255,1],keys:[]}}})
    const {setPaintMode}=await import('/src/lib/paintActions.ts')
    setPaintMode(id,'fill','linear');setPaintMode(id,'stroke','radial')
  },id)
  await expand()
  let labelsWork=true
  if(kind==='light'){const toggle=page.getByRole('switch',{name:'Тени',exact:true}),before=await toggle.getAttribute('aria-checked');await page.locator('[data-field-row="Тени"] label').click();labelsWork=await toggle.getAttribute('aria-checked')!==before;await page.locator('[data-field-row="Тени"] label').click()}
  const g=await geometry()
  ok(labelsWork && g.count>0 && !g.rows.length && !g.gaps.length && !g.lines.length && !g.selects.length,`${kind}: иерархия, подписи без пустых слотов, общий правый край, линия и select 24 px: ${JSON.stringify(g)}`)
  await page.locator('[data-inspector-scroll]').evaluate(el=>el.scrollTop=0)
  await panelShot(kind)
  if(kind==='shape'){
    await page.locator('[data-paint-row="fill"] [data-color-trigger]').hover();await panelShot('paint-hover');await page.locator('aside').hover({position:{x:8,y:8}})
    const bar=page.locator('[data-paint-details="fill"] [data-gradient-bar]')
    await bar.screenshot({path:path.join(OUT,'v2-11c-gradient-first.png')})
    await bar.locator('[data-paint-stop]').last().click();await bar.screenshot({path:path.join(OUT,'v2-11c-gradient-last.png')})
    await bar.locator('[data-paint-stop]').first().click()
  }
  if(kind==='shape') {await page.locator('[data-section="Трансформ"]').scrollIntoViewIfNeeded();await panelShot('transform');await page.locator('[data-section="Маски"]').scrollIntoViewIfNeeded();await panelShot('masks')}
}

section('Все карточки эффектов, включая свои карточки цвета и ASCII')
// Стабилизация бывает только у видео: на картинку она не добавляется, её карточку проверяет e2e/v3-t3.mjs
const types=await ev(()=>window.__fx.EFFECTS.map(d=>d.type).filter(t=>t!=='stabilize')), effectResults=[]
for(const type of types) {
  await select(ids.image)
  const fx=await ev(({id,type})=>{const S=window.__editor;S.getState().updateClip(id,{effects:[]});return window.__effects.addEffect(id,type)}, {id:ids.image,type})
  await expand(`[data-effect="${fx}"]`)
  const card=page.locator(`[data-effect="${fx}"]`);await card.evaluate(el=>el.scrollIntoView({block:'start'}))
  const g=await geometry(`[data-effect="${fx}"]`)
  effectResults.push({type,...g})
  await panelShot(`effect-${type}`)
  if((await card.boundingBox()).height>800){await card.evaluate(el=>el.scrollIntoView({block:'end'}));await panelShot(`effect-${type}-bottom`)}
}
ok(effectResults.every(g=>!g.rows.length&&!g.gaps.length&&!g.lines.length&&!g.selects.length&&!g.overflow.length),`все ${types.length} карточек: ${JSON.stringify(effectResults)}`)
const arrowColors=effectResults.flatMap(g=>g.arrows)
ok(arrowColors.length>10 && new Set(arrowColors).size===1,`одинаковый цвет всех стрелок: ${[...new Set(arrowColors)]}`)

section('Группы анимации, поведение, ключи и узкий экран')
await select(ids.text)
await ev(async id=>{const a=await import('/src/lib/enterExit.ts');window.__animations.applySelectedAnimation(id,'enter',a.TEXT_ANIM_PRESETS[0].id)},ids.text)
// Берём настоящий 3D-пресет из реестра, чтобы проверить обе вложенные линии.
await ev(async id=>{const a=await import('/src/lib/enterExit.ts');window.__animations.applySelectedAnimation(id,'exit',a.ANIM_PRESETS.find(p=>p.group==='3d').id)},ids.text)
// Появление и исчезновение — во вкладке «Анимации» левой панели
await page.locator('[data-side-tab="anim"]').click()
await expand('[data-effects-panel]')
let g=await geometry('[data-effects-panel]')
// С 2026-12-06 группы анимации плоские: друг в друга не вложены, поля от края
ok(!g.rows.length&&!g.lines.length&&!g.selects.length && await page.locator('[data-effects-panel] [data-disclosure-flat]').count()>=4 && await page.locator('[data-effects-panel] [data-disclosure-content] [data-disclosure-content]').count()===0,`группы анимации без вложенности: ${JSON.stringify(g)}`)
await page.locator('[data-animation="exit"] [data-disclosure="Параметры"]').scrollIntoViewIfNeeded();await page.locator('[data-effects-panel]').screenshot({path:path.join(OUT,'v2-11c-animation-nested.png')})
await page.locator('[data-side-tab="effects"]').click()
await page.locator('aside [data-behavior-button="fontSize"]').click()
await page.locator('[data-behavior-add="Пульс"]').click()
g=await geometry('[data-behavior-panel]')
ok(!g.rows.length&&!g.gaps.length&&!g.selects.length,`окно поведения: ${JSON.stringify(g)}`)
await shot('v2-11c-behavior');await page.keyboard.press('Escape')
await select(ids.shape)
const row=page.locator('aside [data-prop="rotation"]'), v=row.locator('[data-prop-value]')
const before=await v.boundingBox();await row.locator('button[title^="Включить анимацию"]').click();const after=await v.boundingBox()
ok(Math.abs(before.x-after.x)<=.5 && Math.abs(before.width-after.width)<=.5 && await row.locator('button[title="Убрать ключ"]').count()===1,'ключи перед значением: включение секундомера не сдвигает XYZ')
await row.scrollIntoViewIfNeeded();await panelShot('animated')
await page.setViewportSize({width:1024,height:700});await expand();g=await geometry()
ok(!g.rows.length&&!g.gaps.length&&!g.lines.length&&!g.selects.length,`1024 px: ${JSON.stringify(g)}`);await panelShot('narrow');await shot('v2-11c-narrow-full')
await page.setViewportSize({width:1512,height:1100})

section('Окна холста и экспорта: те же списки и линии')
await page.locator('[data-canvas-btn]').click();await expand('[data-canvas-menu]');g=await geometry('[data-canvas-menu]')
ok(!g.lines.length && !g.rows.length,'линия настроек размытия и сетка в окне холста');await shot('v2-11c-canvas');await page.keyboard.press('Escape')
await page.getByRole('button',{name:'Меню',exact:true}).click();await shot('v2-11c-file-menu')
await page.getByRole('button',{name:'Экспорт…',exact:true}).click();await page.locator('[data-export-settings]').click();g=await geometry('[data-export-dialog]')
ok(!g.selects.length && !g.lines.length && await page.locator('[data-export-dialog] select').count()>=3,`экспорт: select 24 px, стрелки 6 px и непрерывная линия ${JSON.stringify(g)}`);await shot('v2-11c-export');await page.getByRole('button',{name:'Закрыть экспорт',exact:true}).click()

section('Тяжёлая сцена: последнее значение, конец жеста и одна отмена')
await reset()
// Самая большая местная видеофикстура — 2560×1440; проект и рендер 3840×2160.
if(fs.existsSync('e2e/fixtures/m1-large.mp4')) await importFile(page,'e2e/fixtures/m1-large.mp4',1)
const heavy=await ev(()=>{
 const S=window.__editor,P=S.getState().project,t=window.__project.newTextClip(P,0,{duration:4,text:'ТЯЖЁЛАЯ СЦЕНА',fontFamily:'Arial'},{fontSize:300});S.getState().addClip(t)
 for(const type of ['ascii','gaussBlur','pixels'])window.__effects.addEffect(t.id,type)
 const px=Object.keys(S.getState().clips.find(c=>c.id===t.id).props).find(p=>p.startsWith('fx:pixels:')&&p.endsWith('.size'));window.__keys.writeProp(t.id,px,80)
 const shape=window.__project.newShapeClip(P,0,{duration:4});S.getState().addClip(shape)
 const rows={};for(let i=0;i<20;i++){const c=window.__project.newShapeClip(P,0,{duration:4},{size:[35,35,0],position:[i*70,900,0]});S.getState().addClip(c);rows[S.getState().clips.find(x=>x.id===c.id).track]={mode:'all'}}
 S.setState({rowView:rows});S.getState().setSelection([t.id]);return {text:t.id,shape:shape.id,pixels:Object.keys(S.getState().clips.find(c=>c.id===t.id).props).find(p=>p.startsWith('fx:pixels:')&&p.endsWith('.size'))}
})
const reports=[]
for(const [id,prop,axis,step] of [[heavy.text,'fontSize',null,1],[heavy.text,'rotation',2,.5],[heavy.text,heavy.pixels,null,1],[heavy.shape,'size',0,1]]) {
 await select(id);const f=field(prop,axis??0),{x,y}=await atField(f),v0=await value(id,prop,axis)
 await ev(({id,prop,axis})=>{
  window.__history.checkpoint();const get=()=>{const v=window.__editor.getState().clips.find(c=>c.id===id).props[prop].v;return axis===null?v:v[axis]}
  const probe=window.__panelProbe={writes:[],long:[],frames:[],release:null}
  probe.observer=new PerformanceObserver(l=>probe.long.push(...l.getEntries().map(e=>e.duration)));probe.observer.observe({type:'longtask'})
  probe.off=window.__editor.subscribe((s,p)=>{if(s.clips!==p.clips)probe.writes.push([performance.now(),get()])})
  window.addEventListener('pointerup',()=>{probe.release={at:performance.now(),v:get()}},{once:true})
  const comp=window.__comp,render=comp.render;comp.render=function(...args){probe.frames.push([performance.now(),get()]);return render.apply(this,args)};probe.restore=()=>{comp.render=render}
 },{id,prop,axis})
 await mouse('mouseMoved',x,y,0);await mouse('mousePressed',x,y,1);await burst(x,y,-40);await mouse('mouseReleased',x-40,y,0)
 const atRelease=await value(id,prop,axis);await burst(x-40,y,-40,0);await page.waitForTimeout(100)
 const final=await value(id,prop,axis)
 const report=await ev(()=>{const p=window.__panelProbe;p.observer.disconnect();p.off();p.restore();return {release:p.release.v,afterWrites:p.writes.filter(([at])=>at>p.release.at).length,writes:p.writes.length,long:p.long,framesAfter:p.frames.filter(([at])=>at>p.release.at)}})
 ok(Math.abs(atRelease-v0+40*step)<1e-8 && final===atRelease && report.afterWrites===0,`${prop}: v0−40·${step}=${v0-40*step}, release=${atRelease}, after=${final}, ${JSON.stringify(report)}`)
 await ev(()=>window.__history.undo());ok(await value(id,prop,axis)===v0,`${prop}: одна отмена возвращает ${v0}`)
 reports.push({prop,...report})
}
fs.writeFileSync(path.join(OUT,'v2-11c-load.json'),JSON.stringify(reports,null,2))
// Проверяем промежутки в настоящей раскрытой колонке таймлайна, а не только в инспекторе.
g=await geometry('[data-timeline-scroll]')
ok(!g.gaps.length,`таймлайн: равные промежутки ${JSON.stringify(g.gaps)}`)

section('Потеря указателя и перемонтирование')
await select(heavy.shape)
for(const kind of ['buttons0','capture','cancel','unmount']) {
 const f=field('size'),{x,y}=await atField(f),v0=await value(heavy.shape,'size',0)
 await ev(()=>window.addEventListener('pointerdown',e=>window.__panelPointer=e.pointerId,{once:true,capture:true}))
 await mouse('mouseMoved',x,y,0);await mouse('mousePressed',x,y,1);await mouse('mouseMoved',x-10,y,1);await page.waitForTimeout(30)
 if(kind==='buttons0') await mouse('mouseMoved',x-60,y,0)
 if(kind==='capture') {await f.evaluate(el=>el.releasePointerCapture(window.__panelPointer));await mouse('mouseMoved',x-10,y,1)}
 if(kind==='cancel')await f.evaluate(el=>el.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:window.__panelPointer})))
 if(kind==='unmount')await select(heavy.text)
 const stopped=await value(heavy.shape,'size',0)
 await mouse('mouseMoved',x-80,y,0);await mouse('mouseReleased',x-80,y,0);await page.waitForTimeout(60)
 ok(stopped===v0-10 && await value(heavy.shape,'size',0)===stopped,`${kind}: конец на ${stopped}, движения без кнопки ничего не пишут`)
 await ev(()=>window.__history.undo());await select(heavy.shape)
 ok(await value(heavy.shape,'size',0)===v0,`${kind}: одна отмена до ${v0}`)
}

section('Точка градиента: тот же хук, точное положение и отмена')
await ev(async id=>(await import('/src/lib/paintActions.ts')).setPaintMode(id,'fill','linear'),heavy.shape)
await page.locator('[data-paint-expand="fill"]').click()
const track=page.locator('[data-gradient-track="fill"]'), stop=page.locator('[data-paint="fill"] [data-paint-stop]').first()
const stopId=await stop.getAttribute('data-paint-stop'), prop=`paint:fill:${stopId}.pos`,old=await value(heavy.shape,prop),r=await track.boundingBox(),p=await atField(stop)
await mouse('mouseMoved',p.x,p.y,0);await mouse('mousePressed',p.x,p.y,1);await burst(p.x,p.y,40);await mouse('mouseReleased',p.x+40,p.y,0)
const expected=old+40/r.width,release=await value(heavy.shape,prop)
await burst(p.x+40,p.y,40,0)
ok(Math.abs(release-expected)<1e-8 && await value(heavy.shape,prop)===release,`точка: начальное + dx/width=${expected}, итог ${release}, после отпускания без записей`)
await ev(()=>window.__history.undo());ok(await value(heavy.shape,prop)===old,'точка: одна отмена возвращает исходное положение')
// Отсчёты в одной задаче не должны запускать отдельную запись каждый.
const nf=field('size'),np=await atField(nf),nv=await value(heavy.shape,'size',0)
await mouse('mouseMoved',np.x,np.y,0);await mouse('mousePressed',np.x,np.y,1)
const coalesced=await nf.evaluate(async(el,p)=>{let count=0;const off=window.__editor.subscribe((s,old)=>{if(s.clips!==old.clips)count++});for(let i=1;i<=20;i++)el.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:1,buttons:1,clientX:p.x-i,clientY:p.y}));const sync=count;await new Promise(requestAnimationFrame);off();return {sync,count}},np)
await mouse('mouseReleased',np.x-20,np.y,0)
ok(coalesced.sync===0&&coalesced.count===1&&await value(heavy.shape,'size',0)===nv-20,`20 отсчётов: ноль синхронных записей, одна в кадре, последнее значение ${JSON.stringify(coalesced)}`)
await ev(()=>window.__history.undo())
// Движение точки и её удаление — одна отмена даже у структурного действия со своими checkpoint.
await track.click({position:{x:r.width*.55,y:5}})
const third=page.locator('[data-paint="fill"] [data-paint-stop]').last(),thirdId=await third.getAttribute('data-paint-stop'),tp=await atField(third)
const beforeDelete=await ev(id=>JSON.stringify(window.__editor.getState().clips.find(c=>c.id===id)),heavy.shape)
await mouse('mouseMoved',tp.x,tp.y,0);await mouse('mousePressed',tp.x,tp.y,1);await mouse('mouseMoved',tp.x-12,tp.y,1);await page.waitForTimeout(30);await mouse('mouseMoved',tp.x-12,tp.y+40,1);await mouse('mouseReleased',tp.x-12,tp.y+40,0)
const deleted=await page.locator(`[data-paint-stop="${thirdId}"]`).count()===0
await ev(()=>window.__history.undo())
ok(deleted&&await ev(({id,doc})=>JSON.stringify(window.__editor.getState().clips.find(c=>c.id===id))===doc,{id:heavy.shape,doc:beforeDelete}),'движение и удаление точки: одна отмена восстанавливает весь слой до жеста')
const cancelledStops=[]
for(const event of ['pointercancel','lostpointercapture']){
 const sp=await atField(stop);await mouse('mouseMoved',sp.x,sp.y,0);await mouse('mousePressed',sp.x,sp.y,1);await mouse('mouseMoved',sp.x+12,sp.y,1);await page.waitForTimeout(30)
 await stop.evaluate((el,type)=>el.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:1})),event)
 const v=await value(heavy.shape,prop);await mouse('mouseMoved',sp.x+50,sp.y,0);await mouse('mouseReleased',sp.x+50,sp.y,0)
 cancelledStops.push(v===await value(heavy.shape,prop));await ev(()=>window.__history.undo());cancelledStops.push(await value(heavy.shape,prop)===old)
}
ok(cancelledStops.every(Boolean),'точка: pointercancel и потеря захвата завершают жест без хвоста и сохраняют одну отмену')
await panelShot('gradient');await shot('v2-11c-final')
await ev(()=>window.__persist.flush());await page.reload();await page.waitForFunction(()=>!!window.__editor && window.__editor.getState().clips.length>0)
ok(await page.locator('[data-paint-expand="fill"]').getAttribute('aria-expanded')==='true','открытость Заливки сохранилась после перезагрузки')
ok(errors.length===0,`нет ошибок консоли (${errors.length})`)
} finally {await app.close()}
finish()
