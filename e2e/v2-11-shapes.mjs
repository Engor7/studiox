// Этап 11: реальные контуры, покрытие, вставка, история, автономный проект и экспорт.
import fs from 'node:fs'
import path from 'node:path'
import { exportTo, finish, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const reset = () => ev(() => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], assets: {}, selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, range: null, fxEdit: null, maskSel: null, graphOpen: false, animPreview: null, stageView: { scale: null, ox: 0, oy: 0 } })
  window.__editor.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
})
const shape = (geom = { kind: 'ellipse' }, values = {}, extra = {}) => ev(({ geom, values, extra }) => {
  const S = window.__editor, c = window.__project.newShapeClip(S.getState().project, 0, { geom, duration: 2, ...extra }, { size: [200, 120, 0], radius: 0, fill: [1, 0, 0, 1], strokeWidth: 0, ...values })
  S.getState().addClip(c)
  return c.id
}, { geom, values, extra })
const prop = (id, key, v, keys = []) => ev(({ id, key, v, keys }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
  S.getState().updateClip(id, { props: { ...c.props, [key]: { v, keys: keys.map(([f, v], i) => ({ id: key + i, f, v, ease: { kind: 'linear' } })) } } })
}, { id, key, v, keys })
const patch = (id, p) => ev(({ id, p }) => window.__editor.getState().updateClip(id, p), { id, p })
const get = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const snap = (name, n = 0) => ev(async ({ name, n }) => {
  window.__shapeSnaps ??= {}
  window.__shapeSnaps[name] = await window.__frame.framePixels(n)
}, { name, n })
const pixel = (name, x, y) => ev(({ name, x, y }) => {
  const { data, W, H } = window.__shapeSnaps[name], i = ((H - 1 - y) * W + x) * 4
  return Array.from(data.slice(i, i + 4))
}, { name, x, y })
const rgb = (p, want) => want.every((v, i) => Math.abs(p[i] - v) <= 1)
const hash = (n = 0) => ev(async (n) => {
  const { data } = await window.__frame.framePixels(n)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
}, n)
const png = async (name, n = 0) => fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await ev((n) => window.__frame.framePng(n), n), 'base64'))
const libraryGeom = (id) => ev(async (id) => {
  const lib = await import('/src/lib/library.ts'), shapes = await import('/src/lib/shapeLibrary.ts')
  return shapes.loadShapeGeom((await lib.loadShapes()).find((e) => e.id === id))
}, id)

try {
section('Модель и каталог')
await reset()
const model = await ev(async () => {
  const { reviveClip } = await import('/src/lib/persist/doc.ts'), { defVisible } = await import('/src/lib/props.ts')
  const P = window.__editor.getState().project, c = window.__project.newShapeClip(P, 0), raw = { ...c }
  delete raw.geom
  return { fresh: c.geom, old: reviveClip(raw, P).geom, invalid: reviveClip({ ...raw, geom: { kind: 'path', id: 'broken', d: 'M0 0', vb: [0, 0, 0, 1] } }, P).geom,
    visible: ['rect', 'ellipse', 'path'].map((kind) => defVisible({ path: 'radius' }, { ...c, geom: { kind } })) }
})
ok(model.fresh.kind === 'rect' && model.old.kind === 'rect' && model.invalid.kind === 'rect', 'новый, старый и повреждённый слой безопасно получают rect')
ok(model.visible.join() === 'true,false,false', 'скругление видно только у прямоугольника')
const catalog = await ev(async () => {
  const lib = await import('/src/lib/library.ts'), res = await fetch('/library/shapes.json'), entries = await lib.loadShapes()
  return { count: entries.length, cats: Object.keys(lib.SHAPE_CATEGORIES).filter((cat) => entries.some((e) => e.cat === cat)), ct: res.headers.get('content-type') }
})
ok(catalog.count === 1675 && catalog.cats.length === 12 && catalog.ct.includes('json'), '1675 фигур, все 12 категорий, настоящий JSON')

section('Прямоугольник до байта с версией до этапа')
// При приёмке задаётся URL отдельного сервера с исходным HEAD и прежними незакоммиченными правками.
if (process.env.STUDIOX_SHAPE_BASELINE) {
  const old = await open({ url: process.env.STUDIOX_SHAPE_BASELINE })
  const rectFrames = async (p) => p.evaluate(async () => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], assets: {}, selection: [] })
    S.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, motionBlur: false, background: '#19334d' })
    for (let i = 0; i < 4; i++) {
      const c = window.__project.newShapeClip(S.getState().project, 0, { duration: 1, id: `rect${i}` }, { size: [240-i*25, 170-i*15, 0], position: [130+i*115, 180, i*20], rotation: [i*8, i*11, i*13], radius: i*11, strokeWidth: i*3, fill: [0.1+i*0.2,0.6,0.8,0.3+i*0.2], stroke: [1,0.2,0.3,0.7] })
      c.props.size.keys = [{ id: `a${i}`, f: 0, v: [240-i*25,170-i*15,0], ease: { kind: 'linear' } }, { id: `b${i}`, f: 30, v: [180-i*25,110-i*15,0], ease: { kind: 'linear' } }]
      S.getState().addClip(c)
    }
    const hashes = []
    for (const n of [0, 7, 15, 29]) {
      const { data } = await window.__frame.framePixels(n)
      hashes.push(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(','))
    }
    return hashes
  })
  try { const before = await rectFrames(old.page), after = await rectFrames(page); ok(before.join() === after.join(), 'четыре кадра прямоугольников, 3D, прозрачности, скруглений и анимации размера совпали до байта') }
  finally { await old.close() }
}

section('Круг, обводка и альфа')
await reset()
let id = await shape()
await snap('ellipse')
ok(rgb(await pixel('ellipse', 320, 180), [255, 0, 0]) && rgb(await pixel('ellipse', 225, 125), [0, 0, 0]) && rgb(await pixel('ellipse', 425, 180), [0, 0, 0]), 'эллипс: центр заполнен, угол рамки и точка за краем пустые')
await prop(id, 'strokeWidth', 10); await prop(id, 'stroke', [0, 1, 0, 1]); await snap('stroke')
ok(rgb(await pixel('stroke', 420, 180), [0, 255, 0]) && rgb(await pixel('stroke', 410, 180), [255, 0, 0]) && rgb(await pixel('stroke', 430, 180), [0, 0, 0]), 'обводка 10: по 5 пикселей с каждой стороны края, центр и наружность прежние')
await prop(id, 'fill', [1, 0, 0, 0.5]); await prop(id, 'stroke', [0, 1, 0, 0.5]); await snap('alpha')
ok(rgb(await pixel('alpha', 320, 180), [128, 0, 0]) && rgb(await pixel('alpha', 418, 180), [64, 128, 0]), 'альфа заливки и обводки 50%: premultiplied over по формуле')
await png('v2-11-ellipse-stroke')

section('Настоящие файлы с вырезами')
const rings = await libraryGeom('8350cf17ef1df1'), pattern = await libraryGeom('6a4b603153d16a')
await reset(); id = await shape(rings, { size: [256.4, 256.4, 0], fill: [1, 1, 1, 1] }); await snap('rings')
let correct = true
for (const [r, value] of [[0,0],[40,0],[60,255],[75,0],[90,255],[105,0],[120,255],[132,0]]) correct &&= rgb(await pixel('rings', 320+r, 180), [value,value,value])
ok(correct, 'реальная рамка: три кольца и все отверстия по nonzero, включая пустой центр')
await png('v2-11-rings')
await patch(id, { geom: pattern }); await snap('pattern')
ok(rgb(await pixel('pattern', 320, 180), [0,0,0]) && rgb(await pixel('pattern', 320, 250), [255,255,255]) && rgb(await pixel('pattern', 390, 180), [255,255,255]) && rgb(await pixel('pattern', 380, 240), [0,0,0]), 'реальный узор: четыре ромба и промежутки между ними')
await prop(id, 'strokeWidth', 8); await prop(id, 'stroke', [0,1,0,1]); await snap('patternStroke')
ok(rgb(await pixel('patternStroke', 320, 195), [0,255,0]) && rgb(await pixel('patternStroke', 320, 180), [0,0,0]), 'обводка пути проходит по внутреннему краю и сохраняет вырез')
await png('v2-11-pattern-stroke')

section('Кэш и анимация цвета')
await reset(); id = await shape(rings, { size: [256.4,256.4,0], fill: [1,0,0,1] })
await prop(id, 'fill', [1,0,0,1], [[0,[1,0,0,1]],[30,[0,0,1,1]]])
const rasters = await ev(async (id) => {
  const { FrameRenderer } = await import('/src/render/FrameRenderer.ts')
  const r = new FrameRenderer(new OffscreenCanvas(640,360)), S = window.__editor
  const render = (time, W=640, H=360) => { const s=S.getState(); r.render({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,time,W,H,video:()=>null}) }
  try {
    render(0); const first=r.stats.shapeRasters
    for(let i=1;i<=30;i++)render(i/30)
    const colors=r.stats.shapeRasters
    const c=S.getState().clips.find(c=>c.id===id); S.getState().updateClip(id,{props:{...c.props,strokeWidth:{v:4,keys:[]}}});render(0)
    const stroke=r.stats.shapeRasters
    const cc=S.getState().clips.find(c=>c.id===id);S.getState().updateClip(id,{props:{...cc.props,size:{v:[240,200,0],keys:[]}}});render(0)
    const size=r.stats.shapeRasters
    render(0,1280,720)
    const bucket=r.stats.shapeRasters,clips=S.getState().clips
    S.setState({clips:[]});render(0)
    const freed=r.paths.size===0 && r.shapes.size===0
    S.setState({clips})
    return {first,colors,stroke,size,bucket,freed}
  } finally {r.dispose()}
}, id)
ok(rasters.first === 1 && rasters.colors === 1 && rasters.stroke === 2 && rasters.size === 3 && rasters.bucket === 4 && rasters.freed, `31 цветной кадр без повторного растра; размер, обводка, корзина и очистка: ${JSON.stringify(rasters)}`)
await prop(id, 'strokeWidth', 0); await prop(id, 'size', [256.4,256.4,0]); await snap('color', 15)
ok(rgb(await pixel('color', 440, 180), [128,0,128]), 'середина анимации заливки: RGB 128/0/128 ±1')
const h15 = await hash(15); await hash(2); await hash(29)
ok(await hash(15) === h15, 'перемотка повторяет тот же кадр до байта')

section('Подложка круга и звезды')
for (const kind of ['ellipse', 'star']) {
  await reset()
  await shape({kind:'rect'}, {size:[640,360,0],fill:[0.2,0.4,0.6,1]})
  await ev(async (kind) => (await import('/src/lib/shapeLibrary.ts')).addLibraryShape(kind), kind)
  id = await ev(() => window.__editor.getState().selection[0])
  await prop(id,'fill',[1,1,1,0]);await patch(id,{fxTarget:'back'})
  const fx = await ev((id) => window.__effects.addEffect(id,'dim'),id)
  // «Затемнить» по умолчанию 50%: ожидается половина RGB под силуэтом.
  await snap(kind)
  ok(rgb(await pixel(kind,320,180),[26,51,77]) && rgb(await pixel(kind,225,100),[51,102,153]), `подложка ${kind}: 50% затемнения внутри силуэта, снаружи исходный цвет`)
  if (!fx) throw new Error('Не добавилось затемнение')
}

section('4K, маска, папка, 3D, монтаж')
await reset(); id=await shape({kind:'ellipse'}, {size:[200,120,0],strokeWidth:8,stroke:[0,1,0,1]})
await ev(()=>window.__editor.getState().setProject({quality:6}));await snap('4k')
const high=await ev(()=>({W:window.__shapeSnaps['4k'].W,H:window.__shapeSnaps['4k'].H}))
ok(high.W===3840 && high.H===2160 && rgb(await pixel('4k',1920,1080),[255,0,0]) && rgb(await pixel('4k',2520,1080),[0,255,0]) && rgb(await pixel('4k',2556,1080),[0,0,0]), 'настоящий 4K: размер и 8 логических пикселей обводки сохранены')
await reset();id=await shape(pattern,{size:[256.4,256.4,0],fill:[1,1,1,1]})
const montage=await ev(async(id)=>{
  const S=window.__editor, c=S.getState().clips.find(c=>c.id===id), d=window.__edit.duplicateClip(id,false)
  const copy=S.getState().clips.find(c=>c.id===d)
  window.__edit.removeClip(d)
  const right=window.__cuts.splitClip(id,1)
  const same=S.getState().clips.filter(c=>c.kind==='shape').every(x=>JSON.stringify(x.geom)===JSON.stringify(c.geom))
  return {same,copy:JSON.stringify(copy.geom)===JSON.stringify(c.geom),right}
},id)
ok(montage.copy && montage.same && !!montage.right,'копирование и разрез сохраняют весь контур')
const beforeFps=await hash(15)
await ev(()=>window.__editor.getState().setFps(60))
ok(await hash(30)===beforeFps,'смена частоты кадров сохраняет контур и кадр до байта')
await ev((id)=>{const S=window.__editor;S.getState().setSelection([id]);window.__groups.groupSelection()},id)
const groupId=await ev(()=>window.__editor.getState().selection[0])
await prop(groupId,'rotation',[0,25,12]);await prop(groupId,'position',[320,180,0])
await prop(id,'rotation',[10,0,0]);await prop(id,'scale',[0.8,0.8,1])
const masked=await ev(async(id)=>(await import('/src/lib/maskEdit.ts')).addMask(id,'ellipse',{w:240,h:200}),id)
ok(!!masked && (await get(id)).parent===groupId,'контур в папке с 3D и обычной маской слоя')
await png('v2-11-group-mask-3d',15)

section('Экспорт до кодирования')
await ev(()=>{const S=window.__editor;S.setState({clips:S.getState().clips.map(c=>({...c,duration:0.5})),selection:[]});S.getState().setFps(30)})
const frames=[0,3,7,11,14], preview=[]
for (const n of frames) preview.push(await hash(n))
await ev((frames)=>{
  const proto=Object.getPrototypeOf(window.__comp),original=proto.render
  window.__shapeExport=[];window.__shapeRestore=()=>{proto.render=original}
  proto.render=function(sc){const out=original.call(this,sc);const n=Math.round(sc.time*sc.project.fps);if(this.canvas instanceof OffscreenCanvas && frames.includes(n)){
    const gl=this.gl,data=new Uint8Array(sc.W*sc.H*4);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,data);this.three.resetState()
    window.__shapeExport.push(crypto.subtle.digest('SHA-256',data).then(h=>({n,hash:Array.from(new Uint8Array(h)).join(',')})))
  }return out}
},frames)
try {await exportTo(page,'v2-11-shapes')}finally{await ev(()=>window.__shapeRestore())}
const exported=await ev(()=>Promise.all(window.__shapeExport))
ok(frames.every((n,i)=>exported.some(x=>x.n===n && x.hash===preview[i])),`пять кадров настоящего экспорта совпадают с превью до байта (${exported.length})`)

section('Панель и настоящая мышь')
await reset()
await shape({kind:'rect'},{size:[640,360,0],fill:[0,0,0,1]})
const stageBefore=await page.locator('[data-stage-window]').boundingBox()
await page.locator('[data-shapes-button]').click({button:'right'})
await page.waitForSelector('[data-library-shape] img')
ok(await page.locator('[data-shape-category]').count()===15 && await page.locator('[data-library-shape]').count()===30 && await page.locator('[data-shape-count]').innerText()==='1678 фигур','12 категорий, Все, Недавние, Избранное; первые 30 из каталога 1678')
await shot('v2-11-library-all')
await page.locator('[data-shape-category="favorites"]').click();await shot('v2-11-library-empty')
ok(await page.locator('[data-library-shape]').count()===0,'пустое избранное без лишней полосы сетки')
await page.locator('[data-shape-category="frames"]').click()
const item=page.locator('[data-library-shape="8350cf17ef1df1"]')
await item.scrollIntoViewIfNeeded();await item.hover();await page.locator('[data-shape-favorite="8350cf17ef1df1"]').click()
await page.locator('[data-shape-category="favorites"]').click()
ok(await page.locator('[data-library-shape]').count()===1,'звёздочка помещает ровно одну фигуру в избранное')
await page.locator('[data-shape-category="favorites"]').focus()
await page.keyboard.press('Enter');await page.keyboard.press('Space')
ok(await ev(()=>!window.__editor.getState().playing && window.__editor.getState().renamingId===null),'Enter и Пробел на кнопке панели не запускают переименование или воспроизведение')
await ev(()=>{window.__playback.seek(1);window.__history.resetHistory()})
await page.locator('[data-library-shape]').click()
await page.waitForFunction(()=>window.__editor.getState().clips.length===2)
id=await ev(()=>window.__editor.getState().selection[0])
const inserted=await get(id)
ok(inserted.start===1 && inserted.geom.id==='8350cf17ef1df1' && inserted.props.position.v.join()==='320,180,0' && inserted.props.size.v[0]===inserted.props.size.v[1],'клик добавляет самодостаточный контур на плейхеде по центру и в пропорциях viewBox')
await page.keyboard.press('Meta+z')
ok(await ev(()=>window.__editor.getState().clips.length===1),'добавление отменяется одним шагом')
await page.keyboard.press('Meta+Shift+z')
await page.locator('[data-shape-category="recent"]').click()
ok(await page.locator('[data-library-shape="8350cf17ef1df1"]').count()===1,'повтор возвращает фигуру, Недавние содержат добавленную')
await page.getByLabel('Поиск фигур').fill('несуществующая фигура')
ok(await page.locator('[data-library-shape]').count()===0,'поиск показывает пустой результат')
await page.getByLabel('Поиск фигур').fill('')
// dragTo использует реальные pointer/mouse и нативный HTML Drag and Drop в Chrome.
const target=page.locator('[data-stage-input]'),box=await target.boundingBox()
const drop={x:box.width*0.25,y:box.height*0.8}
await page.locator('[data-shape-category="all"]').click()
await page.locator('[data-library-shape="star"]').dragTo(target,{targetPosition:drop})
await page.waitForFunction(()=>window.__editor.getState().clips.length===3)
const dropped=await ev(()=>window.__editor.getState().clips.find(c=>c.geom?.id==='star'))
// Координаты нативного указателя округляются до целого CSS-пикселя: допуск 1 экранный пиксель.
ok(Math.abs(dropped.props.position.v[0]-160)<=640/box.width && Math.abs(dropped.props.position.v[1]-288)<=360/box.height,'перетаскивание звезды вставляет её в точку броска')
await page.keyboard.press('Meta+z')
ok(await ev(()=>window.__editor.getState().clips.length===2),'перетаскивание отменяется одним шагом')
await ev(async()=>{await(await import('/src/lib/shapeLibrary.ts')).addLibraryShape('1f36e43dee4dfe')})
const wide=await ev(()=>window.__editor.getState().clips.find(c=>c.geom?.id==='1f36e43dee4dfe'))
ok(Math.abs(wide.props.size.v[0]/wide.props.size.v[1]-256.4/55.58)<1e-12,'вытянутая библиотечная фигура получает точное отношение сторон viewBox')
await page.keyboard.press('Meta+z')
await page.locator('[data-shapes-button]').click({button:'right'})
await page.locator('[data-shape-category="arrows"]').click()
await page.locator('[data-library-scroll]').evaluate(el=>el.scrollTop=el.scrollHeight)
await shot('v2-11-library-scroll')
const scroll=await page.locator('[data-library-scroll]').evaluate(el=>({top:el.scrollTop,height:el.clientHeight,total:el.scrollHeight}))
ok(scroll.top>0 && scroll.total>scroll.height,'большой каталог прокручивается в своём окне')
await page.locator('[data-library-scroll]').evaluate(el=>el.scrollTop=0)
await page.locator('[data-shape-background]').click();await shot('v2-11-library-light')
const stageAfter=await page.locator('[data-stage-window]').boundingBox()
ok(stageBefore.width===stageAfter.width,'выпадающее окно не сужает холст')
await page.setViewportSize({width:1024,height:900});await shot('v2-11-library-narrow')
const bounds=await page.locator('[data-library]').boundingBox()
ok(bounds.width===360 && bounds.x>=8 && bounds.x+bounds.width<=1016 && bounds.y+bounds.height<=888,'окно при 1024 px целиком помещается в экран')

section('Папка и перезагрузка без доступа к библиотеке')
await page.setViewportSize({width:1512,height:1100})
const savedGeom=(await get(id)).geom, savedHash=await hash(30)
const saved=await ev(async(id)=>{
 const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('stage11-folder',{create:true})
 const result=await window.__folder.saveTo(dir)
 const doc=JSON.parse(await(await(await dir.getFileHandle('project.studiox')).getFile()).text())
 window.__shapeDir=dir
 return {geom:doc.clips.find(c=>c.id===id).geom,assets:doc.assets,copied:result.copied}
},id)
ok(JSON.stringify(saved.geom)===JSON.stringify(savedGeom) && Object.keys(saved.assets).length===0 && saved.copied.length===0,'папка содержит контур в документе, без внешних файлов фигуры')
await page.locator('[data-library-close]').click()
// При старте редактор читает fonts.json. Фигуры должны открываться без каталога и всех его файлов.
await page.route(url=>url.pathname.startsWith('/library/') && url.pathname!=='/library/fonts.json',route=>route.abort())
await ev(()=>window.__folder.openFrom(window.__shapeDir))
await page.waitForFunction(()=>!window.__editor.getState().opening && !!window.__comp)
ok(await hash(30)===savedHash,'повторное открытие папки без библиотеки сохраняет кадр до байта и сбрасывает кэши')
await ev(()=>window.__persist.flush());await page.reload()
await page.waitForFunction(()=>!!window.__frame && !window.__editor.getState().opening)
ok(await hash(30)===savedHash,'перезагрузка без запросов SVG сохраняет кадр до байта')
ok(await ev(()=>{const s=window.__editor.getState();return !s.libraryOpen && s.shapeFavorites.includes('8350cf17ef1df1') && s.shapeRecent.includes('8350cf17ef1df1')}),'избранное и недавние сохранены, выпадающее окно закрыто после загрузки')
await ev(()=>window.__persist.flush());await page.reload();await page.waitForFunction(()=>!!window.__frame)
ok(await page.locator('[data-library]').count()===0,'закрытое окно остаётся закрытым после перезагрузки')
ok(errors.length===0,'нет ошибок консоли Chrome/Metal')
} finally { await app.close() }
finish()
