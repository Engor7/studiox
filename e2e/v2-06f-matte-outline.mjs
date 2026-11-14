/// Пунктир отдельной маски — настройка просмотра: по умолчанию скрыт, включается отдельно от правки маски.
import {finish,ok,open,section} from './lib.mjs'
const app=await open({viewport:{width:1512,height:1000}}),{page,shot,errors}=app
const ev=(fn,arg)=>page.evaluate(fn,arg),wait=()=>page.waitForTimeout(120)
const select=id=>ev(id=>window.__editor.getState().setSelection([id]),id)
const hash=()=>ev(async()=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',(await window.__frame.framePixels(0)).data))].join(','))
try{
section('Отдельный слой Маска')
ok(await ev(()=>window.__editor.getState().showMatteOutline)===false,'новый профиль: пунктир маски из По слою выключен по умолчанию')
const {id,source}=await ev(()=>{const S=window.__editor;S.setState({clips:[],subjects:[],selection:[],sectionOpen:{},rowView:{},maskSel:null});S.getState().setProject({width:1280,height:720,fps:30,quality:1,background:'#000000',motionBlur:false});const c=window.__project.newShapeClip(S.getState().project,0,{duration:2},{size:[1100,600,0],radius:0,strokeWidth:0,fill:[1,1,1,1]});S.getState().addClip(c);const source=window.__layerMasks.addMaskLayer(),src=S.getState().clips.find(c=>c.id===source);window.__layerMasks.setMatte([c.id],src.track);S.getState().setSelection([c.id]);window.__history.resetHistory();return{id:c.id,source}})
await wait();ok(await page.locator('[data-matte-outline]').count()===0&&await page.locator('[data-matte-outline-toggle]').getAttribute('aria-pressed')==='false','выделение объекта с отдельной маской не показывает пунктир')
const before=await hash(),document=await ev(()=>JSON.stringify(window.__editor.getState().clips))
await page.locator('[data-matte-outline-toggle]').click();await wait()
ok(await page.locator('[data-matte-outline]').count()===1&&await page.locator('[data-matte-outline-toggle]').getAttribute('aria-pressed')==='true','Показать контур маски включает пунктир эллипса отдельного слоя')
ok(await hash()===before&&await ev(()=>JSON.stringify(window.__editor.getState().clips))===document&&await ev(()=>!window.__editor.getState().canUndo),'пунктир не меняет кадр, документ и историю')
await shot('v2-06f-outline-on');await page.locator('[data-matte-outline-toggle]').click();await wait();ok(await page.locator('[data-matte-outline]').count()===0,'повторный клик убирает пунктир');await shot('v2-06f-outline-off')
await select(source);await wait();ok(await page.locator('[data-mask-overlay=ellipse]').count()===1,'выключенный пунктир По слою сохраняет ручки прямой правки выбранной маски')
section('Другой вид источника и память настройки')
const figure=await ev(id=>{const S=window.__editor,c=window.__project.newShapeClip(S.getState().project,0,{duration:2},{size:[500,350,0],radius:0,strokeWidth:0,fill:[1,1,1,1]});S.getState().addClip(c);window.__layerMasks.setMatte([id],S.getState().clips.find(x=>x.id===c.id).track);S.getState().setSelection([id]);return c.id},id);await wait();ok(await page.locator('[data-matte-outline]').count()===0,'фигура как источник маски тоже без пунктира по умолчанию')
await page.locator('[data-matte-outline-toggle]').click();await wait();ok(await page.locator(`[data-matte-outline="${figure}"]`).count()===1,'включение показывает рамку фигуры-источника')
await ev(()=>window.__persist.flush());await page.reload();await page.waitForFunction(()=>!!window.__editor&&window.__editor.getState().clips.length===3);await select(id);await wait();ok(await ev(()=>window.__editor.getState().showMatteOutline)===true&&await page.locator('[data-matte-outline]').count()===1,'выбор включённого контура сохраняется после перезагрузки')
await page.locator('[data-matte-outline-toggle]').click();await ev(()=>window.__persist.flush());await page.reload();await page.waitForFunction(()=>!!window.__editor&&window.__editor.getState().clips.length===3);await select(id);await wait();ok(await ev(()=>window.__editor.getState().showMatteOutline)===false&&await page.locator('[data-matte-outline]').count()===0,'выключенный контур тоже сохраняется после перезагрузки')
ok(errors.length===0,`нет ошибок консоли Chrome/Metal${errors.length?': '+errors.join(' | '):''}`)
}finally{await app.close()}
finish()
