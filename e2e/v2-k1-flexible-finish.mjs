// Независимое завершение любой плавности: формулы, стыки, реальные действия, сохранение и экспорт.
import fs from 'node:fs'
import path from 'node:path'
import { exportTo, finish, hookPng, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } }), { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const load = () => ev(async () => { window.F = { ...await import('/src/lib/ease.ts'), ...await import('/src/lib/easeFinish.ts') } })
await load()
const hash = (f, p = page) => p.evaluate(async f => [...new Uint8Array(await crypto.subtle.digest('SHA-256', (await window.__frame.framePixels(f)).data))].join(','), f)
const hashes = async frames => { const result = []; for (const f of frames) result.push(await hash(f)); return result }
const reset = async () => ev(() => {
  const S = window.__editor
  window.__playback.pause()
  S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, graphOpen: false, graphFocus: null, graphMode: 'value', range: null, easePresets: [], zoom: 180 })
  S.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
})
const scene = (p = page, bases = [{ kind: 'bezier', x1: 1 / 3, y1: 0, x2: 2 / 3, y2: 1 }], settings = null) => p.evaluate(async ({ bases, settings }) => {
  const S = window.__editor, ids = []
  S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null })
  S.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false })
  for (const [i, base] of bases.entries()) {
    const c = window.__project.newShapeClip(S.getState().project, 0, { duration: 2.05, name: ['Плавная', 'Резкая', 'Своя'][i] ?? 'Кривая' }, { size: [100, 60, 0], position: [100, 90 + i * 90, 0], radius: 7, fill: [0.2, 0.7, 1, 1] })
    const ease = settings ? { kind: 'finish', base, finish: settings } : base
    c.props.position = { v: [100, 90 + i * 90, 0], keys: [{ id: c.id + '-a', f: 0, v: [100, 90 + i * 90, 0], ease }, { id: c.id + '-b', f: 60, v: [430, 90 + i * 90, 0], ease: { kind: 'linear' } }] }
    S.getState().addClip(c); ids.push(c.id)
    await new Promise(requestAnimationFrame)
  }
  S.setState({ selection: ids, keySelection: new Set(ids.map(id => id + '-a')) })
  window.__playback.seek(1.7)
  return ids
}, { bases, settings })
const current = () => ev(() => window.__editor.getState().clips.filter(c => c.props.position?.keys.length).map(c => c.props.position.keys[0].ease))
const choose = label => page.locator('[data-ease-finish]').getByRole('button', { name: label, exact: true }).click()
const number = async (name, value) => {
  const group = page.locator(`[data-ease-finish-${name}]`)
  await group.locator('[data-numfield]').click()
  await group.locator('input').fill(String(value)); await group.locator('input').press('Enter')
}
const settings = { kind: 'spring', amount: 0.2, count: 2, span: 0.4, damping: 0.5 }
const smooth = { kind: 'bezier', x1: 1 / 3, y1: 0, x2: 2 / 3, y2: 1 }

section('Все исходные кривые и нейтральность')
const all = await ev(() => [window.F.LINEAR, window.F.HOLD, window.F.EASY_EASE, { kind: 'bezier', x1: 0.16, y1: -0.15, x2: 0.7, y2: 1.2 }, ...Object.keys(window.F.EASE_FNS).map(fn => ({ kind: 'fn', fn }))])
const combinations = await ev(({ all, settings }) => {
  const A = window.F
  let neutral = 0, before = 0, finite = true
  for (const base of all) for (const kind of ['overshoot', 'spring', 'bounce']) {
    const e = { kind: 'finish', base, finish: { ...settings, kind } }, zero = { ...e, finish: { ...e.finish, amount: 0 } }
    for (let i = 0; i <= 300; i++) {
      const p = i / 300, v = A.evalEase(e, p)
      neutral = Math.max(neutral, Math.abs(A.evalEase(zero, p) - A.evalEase(base, p)))
      if (p <= 0.6) before = Math.max(before, Math.abs(v - A.evalEase(base, p)))
      finite &&= Number.isFinite(v)
    }
  }
  return { neutral, before, finite, n: all.length * 3 }
}, { all, settings })
ok(combinations.neutral === 0 && combinations.before === 0 && combinations.finite, `${combinations.n} сочетания: 0% точно равно исходнику, подход до стыка не меняется, результат конечен`)
const formula = await ev(settings => {
  const A = window.F, base = A.EASY_EASE, sample = (kind, p) => A.evalEase({ kind: 'finish', base, finish: { ...settings, kind } }, p)
  const start = 0.6, peak = 0.76, h = 1e-6, f = p => 3 * p * p - 2 * p ** 3
  const u = 0.5, width = peak - start
  const bridge = (2*u**3-3*u*u+1)*f(start)+(u**3-2*u*u+u)*width*6*start*(1-start)+(-2*u**3+3*u*u)*1.2
  const springT = 0.125, springP = peak + (1-peak)*springT
  const spring = 1 + 0.2*Math.exp(-4.5*springT*springT)*(1-springT*springT*(3-2*springT))*Math.cos(4*Math.PI*springT)
  const ratio = 0.55, total = 1 + ratio, bounceP = peak + (1-peak)*0.5/total
  return { bridge: sample('spring', start+width*u)-bridge, peak: ['overshoot','spring'].map(k=>sample(k,peak)), spring: sample('spring',springP)-spring, bounce: sample('bounce',bounceP), joins: ['overshoot','spring','bounce'].flatMap(k=>[start,peak].map(p=>Math.abs((sample(k,p)-sample(k,p-h))/h-(sample(k,p+h)-sample(k,p))/h))), end: ['overshoot','spring','bounce'].map(k=>Math.abs((sample(k,1)-sample(k,1-h))/h)), off: sample('spring',1) }
}, settings)
ok(Math.abs(formula.bridge) < 1e-12 && formula.peak.every(v => Math.abs(v - 1.2) < 1e-12) && Math.abs(formula.spring) < 1e-12 && Math.abs(formula.bounce - 0.8) < 1e-12, 'Независимые формулы Эрмита, перелёта 20%, затухания и первого отскока 20%')
// Односторонние разности отличаются на O(h): при h=1e−6 и этих длительностях/амплитудах <0,003.
ok(formula.joins.every(x => x < 0.003) && formula.end.every(x => x < 0.003) && formula.off === 1, `C1 на входе и первом пике/касании, нулевая скорость в конце: ${JSON.stringify(formula)}`)
const tiny = await ev(settings => {
  const A = window.F, f = { ...settings, amount: 1e-4 }, e = { kind: 'finish', base: A.EASY_EASE, finish: f }
  const span = f.span * f.amount / 0.02, peak = 1 - span * 0.6
  return { at: A.evalEase(e, peak), base: A.evalEase(e.base, 0.9), before: A.evalEase(e, 0.9), nearEnd: A.evalEase(e, 1 - 1e-8) }
}, settings)
ok(tiny.base === tiny.before && Math.abs(tiny.at - 1.0001) < 1e-12 && Math.abs(tiny.nearEnd - 1) < 1e-7, 'Малая сила действительно вычисляет завершение: точный пик 0,01%, остальная кривая прежняя, конец непрерывен')

if (process.env.STUDIOX_BEFORE_URL) {
  section('Прежние кадры и нулевая сила до байта')
  const old = await open({ url: process.env.STUDIOX_BEFORE_URL })
  try {
    for (const base of [smooth, { kind: 'linear' }, ...['inBack','outElastic','inOutBounce'].map(fn=>({kind:'fn',fn}))]) {
      await scene(old.page, [base]); await scene(page, [base])
      const frames = [0, 7, 30, 47, 59], baseline = []
      for (const f of frames) baseline.push(await hash(f, old.page))
      const fresh = await hashes(frames)
      const checks = []
      for (const kind of ['overshoot','spring','bounce']) {
        await scene(page, [base], { ...settings, kind, amount: 0 })
        checks.push((await hashes(frames)).every((h, i)=>h===baseline[i]))
      }
      ok(fresh.every((h,i)=>h===baseline[i]) && checks.every(Boolean), `${base.fn ?? base.kind}: прежняя и три нейтральных версии, пять кадров до байта как c893482`)
    }
    ok(old.errors.length === 0, 'В прежнем коммите нет ошибок консоли')
  } finally { await old.close() }
}

section('Интерфейс: произвольная плавность и независимое завершение')
await reset()
const bases = [smooth, {kind:'fn',fn:'inOutSine'}, {kind:'bezier',x1:0.2,y1:0.1,x2:0.65,y2:1}]
let ids = await scene(page, bases)
await choose('Пружина')
ok((await current()).every((e,i)=>e.kind==='finish' && JSON.stringify(e.base)===JSON.stringify(bases[i]) && e.finish.kind==='spring'), 'Пружина добавляется трём разным кривым, собственная плавность каждой сохранена')
await ev(() => window.__history.checkpoint())
const box = await page.locator('[data-ease-finish-amount] [data-numfield]').boundingBox()
await page.mouse.move(box.x+box.width/2,box.y+box.height/2); await page.mouse.down()
await page.mouse.move(box.x+box.width/2-2,box.y+box.height/2,{steps:2}); await page.waitForTimeout(400)
await page.mouse.move(box.x+box.width/2-5,box.y+box.height/2,{steps:3}); await page.mouse.up(); await page.waitForTimeout(320)
ok((await current()).every(e=>Math.abs(e.finish.amount-0.1)<1e-12), 'Жест с паузой меняет только размах, у трёх разных основ')
await page.keyboard.press('Meta+KeyZ')
ok((await current()).every(e=>e.finish.amount===0.15), 'Одна отмена возвращает весь жест')
await page.keyboard.press('Meta+Shift+KeyZ')
await page.locator('[data-ease="inOutCubic"]').click()
ok((await current()).every(e=>e.base.fn==='inOutCubic' && Math.abs(e.finish.amount-0.1)<1e-12 && e.finish.kind==='spring'), 'Смена миниатюры easing сохраняет завершение')
await page.getByRole('button',{name:'Линейная',exact:true}).click()
ok((await current()).every(e=>e.base.kind==='linear' && e.finish.kind==='spring') && (await page.getByRole('button',{name:'Линейная',exact:true}).getAttribute('class')).includes('ring-line-strong'), 'Линейная основа тоже сохраняет пружину и правильно отмечена в интерфейсе')
await page.getByRole('button',{name:'Easy Ease',exact:true}).click()
ok((await current()).every(e=>e.kind==='finish' && e.base.kind==='bezier' && Math.abs(e.base.x1-1/3)<1e-12 && e.finish.kind==='spring'), 'Easy Ease и F9 меняют плавность, пружина остаётся')
await number('amount',20); await number('count',2.5); await number('span',45); await number('damping',65)
ok((await current()).every(e=>e.finish.amount===0.2 && e.finish.count===2.5 && e.finish.span===0.45 && e.finish.damping===0.65), 'Размах, дробные колебания, длина и затухание вводятся независимо')
await shot('v2-k1-flex-spring')
await choose('Отскок'); await number('count',3)
ok((await current()).every(e=>e.base.kind==='bezier' && e.finish.kind==='bounce' && e.finish.amount===0.2 && e.finish.count===3), 'Смена характера сохраняет плавность, силу и длину')
await shot('v2-k1-flex-bounce')
await choose('Перелёт'); await shot('v2-k1-flex-overshoot')
await page.locator('[data-save-ease]').click()
await page.locator('[data-ease-section] input[placeholder="Название"]').fill('Мягко с перелётом')
await page.locator('[data-ease-section] input[placeholder="Название"]').press('Enter')
ok(await ev(()=>window.__editor.getState().easePresets.some(p=>p.ease.kind==='finish' && p.ease.base.kind==='bezier' && p.ease.finish.kind==='overshoot')), 'Своя кривая сохраняет обе части')
await choose('Без')
ok((await current()).every(e=>e.kind==='bezier'), 'Без завершения возвращает исходную плавность без преобразования')
await page.locator('[data-ease="Мягко с перелётом"]').click()
ok((await current()).every(e=>e.kind==='finish' && e.finish.kind==='overshoot'), 'Сохранённый составной пресет применяется целиком')

section('Разделение, график и ручки основы')
await reset(); ids = await scene(page, [smooth], settings)
const split = await ev(id => {
  const S=window.__editor,c=S.getState().clips.find(c=>c.id===id),p=c.props.position
  const before=Array.from({length:61},(_,f)=>window.__anim.evalProp(p,f)[0])
  const key=window.__keys.insertKeyOnCurve(id,'position',49),after=S.getState().clips.find(c=>c.id===id).props.position
  const delta=Math.max(...before.map((v,f)=>Math.abs(v-window.__anim.evalProp(after,f)[0])))
  S.setState({keySelection:new Set([key])}); window.__keys.deleteSelectedKeys()
  const joined=S.getState().clips.find(c=>c.id===id).props.position.keys
  return {delta,n:joined.length,ease:joined[0].ease}
},ids[0])
ok(split.delta<1e-9 && split.n===2 && split.ease.kind==='finish' && split.ease.a===undefined && split.ease.b===undefined, `Вставка ключа внутри пружины и удаление сохраняют 61 значение и составную кривую: ${split.delta}`)
const handles = await ev(id=>{
  const S=window.__editor,c=S.getState().clips.find(c=>c.id===id),p=c.props.position,original=p.keys[0].ease
  const keys=window.__curves.moveHandle(p.keys,0,'out',0.25,0.12,window.__curves.deltaOf(c,'position'))
  S.getState().updateClip(id,{props:{...c.props,position:{...p,keys}}})
  S.setState({keySelection:new Set([keys[0].id]),graphOpen:true,graphMode:'value'})
  return {f:keys[0].ease.finish,old:original.finish,base:keys[0].ease.base}
},ids[0])
ok(JSON.stringify(handles.f)===JSON.stringify(handles.old) && handles.base.x1===0.25 && handles.base.y1===0.12, 'Правка ручки меняет исходную Безье и сохраняет завершение')
await page.locator('[data-graph] canvas').waitFor()
await shot('v2-k1-flex-graph-value')
await ev(()=>window.__editor.setState({graphMode:'speed'})); await shot('v2-k1-flex-graph-speed')
await scene(page,[smooth],settings)
for(const mode of ['value','speed']){
  await ev(mode=>window.__editor.setState({graphOpen:true,graphMode:mode}),mode)
  await page.locator('[data-graph] canvas').waitFor()
  const actual=await ev(async mode=>{
    const ctx=document.querySelector('[data-graph] canvas').getContext('2d'),old={},paths=[]; let points=[]
    for(const name of ['beginPath','moveTo','lineTo','stroke']){old[name]=ctx[name];ctx[name]=function(...args){if(name==='beginPath')points=[];if(name==='moveTo'||name==='lineTo')points.push(args);if(name==='stroke'&&this.lineWidth===1.5&&points.length>20)paths.push(points.slice());return old[name].apply(this,args)}}
    window.__editor.setState(s=>({keySelection:new Set(s.keySelection)}));await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame)
    for(const[name,fn]of Object.entries(old))ctx[name]=fn
    const A=window.__graph,s=window.__editor.getState(),c=A.graphData(s).curves[0],g=window.__graphView,sc=g.scales.byProp.get(c.prop.id),v=g.view
    const f=p=>{if(p<=0.6)return 3*p*p-2*p**3;if(p<0.76){const u=(p-0.6)/0.16;return (2*u**3-3*u*u+1)*0.648+(u**3-2*u*u+u)*0.16*1.44+(-2*u**3+3*u*u)*1.2}const t=(p-0.76)/0.24;return 1+0.2*Math.exp(-4.5*t*t)*(1-t*t*(3-2*t))*Math.cos(4*Math.PI*t)}
    const line=paths[0]??[]
    return {n:line.length,errors:[0.1,0.62,0.76,0.85,0.95].map(q=>{
      const x=A.xOfFrame(c.prop.clip,q*60,30,v),p=line.reduce((a,b)=>Math.abs(b[0]-x)<Math.abs(a[0]-x)?b:a,[Infinity,Infinity]),t=A.frameOfX(c.prop.clip,p[0],30,v)/60
      const value=mode==='value'?100+330*f(t):165*(f(t+0.001)-f(t-0.001))/0.002
      return Math.abs(p[1]-A.yOf(sc,value,v))
    })}
  },mode)
  ok(actual.n>20 && actual.errors.every(d=>d<1e-6), `Реальные команды Canvas ${mode}, пять точек против независимой составной формулы: ${JSON.stringify(actual)}`)
}
const different = await ev(settings=>{
  const A=window.F,e={kind:'finish',base:A.EASY_EASE,finish:settings},b={...e,finish:{...settings,damping:0.9}}
  const {left,right}=A.splitEase(e,0.7)
  return !A.sameEase(e,b) && JSON.stringify(A.fitBezier(e))!==JSON.stringify(A.fitBezier(b)) && JSON.stringify(A.joinEase(left,{...right,finish:b.finish}))===JSON.stringify(left)
},settings)
ok(different, 'Сравнение, кэш аппроксимации и склейка учитывают настройки завершения')

section('Сохранение, монтаж и экспорт')
await reset(); ids=await scene(page,[smooth],settings)
await ev(id=>window.__keys.writeProp(id,'rotation',[15,25,10]),ids[0])
const animationPreset=await ev(async settings=>{
  const S=window.__editor,c=S.getState().clips[0],a=(await import('/src/lib/enterExit.ts')).makeAnim('slide',30)
  const ease={kind:'finish',base:window.F.EASY_EASE,finish:settings}
  const revived=(await import('/src/lib/persist/doc.ts')).reviveClip(JSON.parse(JSON.stringify({...c,enter:{...a,ease}})),S.getState().project)
  return JSON.stringify(revived.enter.ease)===JSON.stringify(ease)
},settings)
ok(animationPreset,'Составной сохранённый пресет читается и у появления слоя через настоящий reviveClip')
const frames=[0,30,43,49,55,59],reference=await hashes(frames)
await ev(()=>{window.__history.checkpoint();window.__playback.seek(1.5);window.__cuts.splitAtPlayhead()})
ok((await hashes(frames)).every((h,i)=>h===reference[i]), 'Разрез посреди завершения сохраняет кадры до байта')
await ev(()=>window.__history.undo())
await ev(id=>window.__editor.getState().select(id),ids[0])
await page.keyboard.press('Meta+KeyD')
ok((await current()).length===2 && (await current()).every(e=>e.kind==='finish' && e.finish.kind==='spring'), 'Копия слоя сохраняет исходную кривую и завершение')
await ev(()=>window.__history.undo()); await ev(id=>window.__editor.getState().select(id),ids[0]); await page.keyboard.press('Meta+KeyG')
ok((await hashes(frames)).every((h,i)=>h===reference[i]), 'Группа сохраняет кадры завершения до байта')
const folder=await ev(async()=>{
  const d=await(await navigator.storage.getDirectory()).getDirectoryHandle('k1-flexible',{create:true})
  await window.__folder.saveTo(d); const {doc}=await window.__folder.readProject(d); await window.__folder.openFrom(d)
  return doc.clips.some(c=>Object.values(c.props).some(p=>p.keys.some(k=>k.ease.kind==='finish')))
})
ok(folder && (await hashes(frames)).every((h,i)=>h===reference[i]), 'Настоящая папка OPFS сохраняет составную кривую и кадры')
await ev(()=>window.__persist.flush()); await page.reload()
await page.waitForFunction(()=>!!window.__folder && window.__editor.getState().clips.length>0); await load()
ok((await hashes(frames)).every((h,i)=>h===reference[i]), 'Перезагрузка сохраняет завершение и кадры до байта')
await reset(); ids=await scene(page,[smooth],settings)
const capture=await ev(async frames=>{
  const proto=Object.getPrototypeOf(window.__comp),orig=proto.render,got=new Map()
  proto.render=function(sc){const r=orig.call(this,sc),f=Math.round(sc.time*30);if(this!==window.__comp && frames.includes(f)){const gl=this.gl,a=new Uint8Array(sc.W*sc.H*4);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,a);this.three.resetState();got.set(f,a)}return r}
  try {const s=window.__editor.getState();await window.__exporter.startExport({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,format:'mp4',quality:'max',onProgress:()=>{}}).promise} finally {proto.render=orig}
  let diff=0
  for(const f of frames){const a=got.get(f),b=(await window.__frame.framePixels(f)).data;if(!a)return {n:got.size,diff:-1};diff+=a.reduce((n,v,i)=>n+(v!==b[i]?1:0),0)}
  return {n:got.size,diff}
},[43,49,55])
ok(capture.n===3 && capture.diff===0, 'Три кадра завершения настоящего MP4 до кодирования совпали с превью до байта')

// Кадры для визуальной приёмки движения: собственная плавность + каждый вид завершения.
for(const kind of ['overshoot','spring','bounce']){
  await scene(page,[smooth],{...settings,kind})
  const movie=await exportTo(page,`v2-k1-flex-${kind}`)
  ok(fs.statSync(movie).size>1000, `Настоящий ролик для просмотра: ${kind}`)
  for(const f of [36,42,46,49,52,55,58,60])await hookPng(page,f,path.join(OUT,`v2-k1-flex-${kind}-${f}.png`))
}
await page.setViewportSize({width:1024,height:800})
await page.locator('[data-ease-finish]').scrollIntoViewIfNeeded(); await shot('v2-k1-flex-small')
ok(errors.length===0, `Нет ошибок консоли: ${errors.length}`)
await app.close(); finish()
