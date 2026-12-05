/// B4: фигура пером и от руки через интерфейс; независимые замеры покрытия, края и общей краски.
import { smoke, ok, section } from './smoke.mjs'

const node = (x, y, i = [0, 0], o = [0, 0]) => ({ p: [x, y], i, o })
const square = { points: [node(-200, -200), node(200, -200), node(200, 200), node(-200, 200)], closed: true }
const curve = { points: [node(-220, 0, [0, 110], [0, -110]), node(0, -150, [-110, 0], [110, 0]), node(220, 0, [0, -110], [0, 110]), node(0, 150, [110, 0], [-110, 0])], closed: true }

await smoke(async h => {
  const { page } = h
  const number = async (path, value) => {
    const row = page.locator(`aside [data-prop="${path}"]`).first()
    await row.locator('[data-numfield]').first().click()
    await row.locator('input').fill(String(value)); await row.locator('input').press('Enter')
  }
  const tool = async kind => {
    await page.locator('[data-line-button]').click({ button: 'right' })
    await page.locator(`[data-line-tool="${kind}"]`).click()
  }
  const solid = async (side, hex) => {
    await page.locator(`[data-paint-row="${side}"] [data-color-trigger]`).click()
    const input = page.locator('[data-color-input]')
    await input.fill(hex); await input.press('Enter'); await page.keyboard.press('Escape')
  }
  const pixel = (name, x, y) => h.px(name, x / 800, y / 600)
  const filled = (path, values = {}) => h.add('Line', { path, fillOn: true, enter: null }, { fill: [1, 0, 0, 1], stroke: [1, 1, 1, 1], strokeWidth: 10, ...values })

  section('Плашка: пять точек пером, градиент руками, чистая заливка')
  await h.reset([1200, 720])
  await tool('pen')
  for (const [a, b] of [[[0.22, 0.4], [0.24, 0.32]], [[0.43, 0.28], [0.52, 0.28]], [[0.76, 0.39], [0.8, 0.45]], [[0.7, 0.68], [0.62, 0.72]], [[0.26, 0.63], [0.2, 0.58]]]) await h.drag(a, b)
  await page.locator('[data-line-overlay="pen"] [data-path-point="0"]').click()
  let id = await h.ev(() => window.__editor.getState().selection[0])
  let c = await h.clip(id)
  ok(c.path.closed && c.fillOn && c.path.points.length === 5 && !c.enter, `замыкание пяти точек сразу показывает залитую фигуру: ${JSON.stringify({closed:c.path.closed,fillOn:c.fillOn,n:c.path.points.length,enter:c.enter?.preset})}`)
  if (!c.fillOn) { await h.shot('v3-b4-closure'); throw new Error('Замыкание не включило заливку') }
  await solid('fill', '4263EB')
  await page.locator('[data-paint-expand="fill"]').click()
  await page.locator('[data-paint-mode="fill"]').selectOption('linear')
  await page.locator('[data-paint-row="fill"] [data-color-trigger]').click()
  const base = (await h.clip(id)).props['paint:fill.angle'].v
  const handle = await page.locator('[data-gradient-overlay="fill"] [data-gradient-handle="last"]').boundingBox()
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down()
  await page.mouse.move(handle.x + handle.width / 2 - 20, handle.y + handle.height / 2 - 75, { steps: 12 }); await page.mouse.up()
  ok(Math.abs((await h.clip(id)).props['paint:fill.angle'].v - base) > 10, 'ручка на холсте поворачивает градиент заливки')
  await page.keyboard.press('Escape')
  await number('strokeWidth', 0)
  await page.getByTitle('Текст — новым слоем над выбранным', { exact: true }).click()
  await page.locator('aside textarea[placeholder="Текст"]').fill('СВОЯ ФОРМА')
  await number('fontSize', 64)
  await h.drag([0.4, 0.3], [0.4, 0.5])
  await h.snap('plate-placement')
  const textY=await h.ev(()=>{const {data,W,H}=window.__snaps['plate-placement'];let sum=0,n=0;for(let i=0;i<data.length;i+=4)if(data[i]>250&&data[i+1]>250&&data[i+2]>250){sum+=H-1-Math.floor(i/4/W);n++}return sum/Math.max(1,n)})
  ok(Math.abs(textY-360)<24,`текст мышью поставлен в середину плашки: центр букв Y=${textY.toFixed(1)} px`)
  await h.select(id); await h.wait(200)
  await h.png('v3-b4-plate'); await h.shot('v3-b4-panel')
  await h.ev(() => window.__editor.setState({ stageView: { scale: 1, ox: 0, oy: 0 } }))
  await h.shot('v3-b4-plate-200'); await h.ev(() => window.__editor.setState({ stageView: { scale: null, ox: 0, oy: 0 } }))
  await h.select([]); await h.clickAt(0.5, 0.63)
  ok(await h.ev(id => window.__editor.getState().selection.includes(id), id), 'настоящий клик внутри заливки выделяет фигуру')
  await page.locator('aside [data-disclosure="Контур"] > button').click()
  await page.locator('[data-line-edit]').click()
  const point = await page.locator('[data-line-overlay="edit"] [data-path-point="1"]').boundingBox()
  await page.mouse.move(point.x + point.width / 2, point.y + point.height / 2); await page.mouse.down()
  await page.mouse.move(point.x + point.width / 2, point.y + point.height / 2 - 30, { steps: 12 })
  await h.snap('drag-live'); await page.mouse.up(); await h.snap('drag-released')
  await h.same('drag-live', 'drag-released', 'заливка обновляется во время правки точки, до отпускания мыши')
  await page.keyboard.press('Meta+KeyZ'); await page.keyboard.press('Escape')
  await page.getByRole('switch', { name: 'Замкнуть', exact: true }).click()
  ok(!(await h.clip(id)).path.closed, '«Замкнуть» размыкает контур')
  await page.getByRole('switch', { name: 'Замкнуть', exact: true }).click()
  ok((await h.clip(id)).path.closed && (await h.clip(id)).fillOn, 'повторное замыкание сохраняет заливку и градиент')
  await page.locator('[data-paint-on="fill"]').click()
  ok(!(await h.clip(id)).fillOn, 'заливка выключается отдельно от обводки')
  await page.keyboard.press('Meta+KeyZ'); await h.wait(100)
  ok((await h.clip(id)).fillOn, 'одна отмена возвращает заливку')
  await h.reloadKeeps(0)

  section('Клякса от руки: близкий конец замыкает, далёкий остаётся открытым')
  await h.reset([800, 600]); await tool('free')
  const stroke = []
  for (let k = 0; k <= 80; k++) {
    const a = k / 80 * Math.PI * 2, r = 1 + 0.13 * Math.sin(3 * a) + 0.08 * Math.cos(5 * a)
    stroke.push([0.5 + 0.27 * r * Math.cos(a), 0.5 + 0.29 * r * Math.sin(a)])
  }
  const start = await h.at(...stroke[0]); await page.mouse.move(start.x, start.y); await page.mouse.down()
  for (const p of stroke.slice(1)) { const q = await h.at(...p); await page.mouse.move(q.x, q.y) }
  await page.mouse.up(); await h.wait(150)
  id = await h.ev(() => window.__editor.getState().selection[0]); c = await h.clip(id)
  ok(c.path.closed && c.fillOn, 'штрих, закончившийся около начала, замкнут и залит')
  await number('strokeWidth', 6); await solid('fill', 'FF735C'); await solid('stroke', 'FFF1DC')
  await h.png('v3-b4-edge'); await h.shot('v3-b4-free-panel')
  await tool('free'); await h.drag([0.15, 0.86], [0.85, 0.86], { steps: 30 })
  const openId = await h.ev(() => window.__editor.getState().selection[0])
  ok(!(await h.clip(openId)).path.closed && !(await h.clip(openId)).fillOn, 'далёкий конец оставляет штрих открытым без заливки')
  await h.patch(openId, { hidden: true })
  await h.select(id)
  await page.locator('[data-side-tab="anim"]').click()
  await page.locator('[data-animation="enter"] [data-anim-preset="draw"]').hover();await h.wait(180)
  const middle=await h.at(0.5,0.5),preview=await page.screenshot({clip:{x:middle.x-2,y:middle.y-2,width:4,height:4}})
  const previewRed=await h.ev(async png=>{const img=await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob()),cv=new OffscreenCanvas(img.width,img.height),ctx=cv.getContext('2d');ctx.drawImage(img,0,0);const data=ctx.getImageData(0,0,img.width,img.height).data;let max=0;for(let i=0;i<data.length;i+=4)max=Math.max(max,data[i]);img.close();return max},preview.toString('base64'))
  ok(previewRed<=1,`наведение на «Прорисовку»: в начале просмотра виден только контур, заливка скрыта (${previewRed})`)
  await page.locator('[data-animation="enter"] [data-anim-preset="draw"]').click()
  const duration = page.locator('[data-animation="enter"] [data-anim-duration]')
  await duration.locator('[data-numfield]').click(); await duration.locator('input').fill('1'); await duration.locator('input').press('Enter')
  await page.mouse.move(20, 20); await h.wait(150)
  ok((await h.clip(id)).enter.frames === 30, 'появление «Прорисовка» имеет явную длительность 1 с')
  await h.strip('v3-b4-draw', [0, 6, 12, 18, 22, 25, 28, 30], { width: 400, cols: 4 })
  await h.snap('draw-mid', 15); await h.snap('draw-late', 26); await h.snap('draw-full', 30)
  const mid = await pixel('draw-mid', 400, 300), late = await pixel('draw-late', 400, 300), full = await pixel('draw-full', 400, 300)
  ok(mid[0] === 0 && late[0] > 0 && late[0] < full[0] && full[0] >= 250, `сначала контур, затем заливка: центр ${mid[0]} → ${late[0]} → ${full[0]}`)
  await page.locator('[data-animation="exit"] [data-anim-preset="draw"]').click()
  const exitDuration=page.locator('[data-animation="exit"] [data-anim-duration]')
  await exitDuration.locator('[data-numfield]').click();await exitDuration.locator('input').fill('1');await exitDuration.locator('input').press('Enter')
  await page.mouse.move(20,20)
  await h.strip('v3-b4-exit',[59,62,65,68,72,78,84,89],{width:400,cols:4})
  await h.snap('exit-first',59);await h.snap('exit-middle',72)
  ok((await pixel('exit-first',400,300))[0]>=250&&(await pixel('exit-middle',400,300))[0]===0,'при исчезновении заливка уходит раньше конца обводки')

  section('Красный квадрат 400×400: цвет, обводка, стык по восьми нормалям')
  await h.reset([800, 600]); id = await filled(square); await h.snap('square')
  const inside = await pixel('square', 400, 300), border = await pixel('square', 200, 300), outside = await pixel('square', 190, 300)
  ok(Math.abs(inside[0] - 255) <= 1 && inside[1] <= 1 && inside[2] <= 1 && border.slice(0, 3).every(x => x >= 254) && outside.slice(0, 3).every(x => x <= 1), `центр красный, обводка белая, снаружи фон: ${inside}; ${border}; ${outside}`)
  const seam = await h.ev(() => {
    const { data, W, H } = window.__snaps.square
    const normals = [[200,220,-1,0],[200,380,-1,0],[600,220,1,0],[600,380,1,0],[320,100,0,-1],[480,100,0,-1],[320,500,0,1],[480,500,0,1]]
    let minAlpha=255,minRed=255,maxOther=0
    for(const [x,y,nx,ny] of normals) for(let s=-12;s<=4;s++) {
      const px=Math.round((x+nx*s)/800*(W-1)),py=Math.round((y+ny*s)/600*(H-1))
      const i=((H-1-py)*W+px)*4
      minAlpha=Math.min(minAlpha,data[i+3]);minRed=Math.min(minRed,data[i]);maxOther=Math.max(maxOther,Math.abs(data[i+1]-data[i+2]))
    }
    return {minAlpha,minRed,maxOther}
  })
  ok(seam.minAlpha >= 253 && seam.minRed >= 253 && seam.maxOther <= 2, `восемь нормалей: альфа ≥0,99, красный канал ≥253, без тёмной полосы: ${JSON.stringify(seam)}`)

  section('Край и градиент совпадают со слоем «Фигура»')
  await h.reset([800,600]); id=await filled(curve,{strokeWidth:0,fill:[1,1,1,1]}); await h.snap('line-edge')
  const geom=await h.ev(async path=>{ const {pathD}=await import('/src/lib/lineShapes.ts');return {kind:'path',id:'same',d:pathD(path),vb:[-220,-150,440,300]} },curve)
  await h.patch(id,{hidden:true})
  const shape=await h.add('Shape',{geom},{size:[440,300,0],strokeWidth:0,fill:[1,1,1,1]});await h.snap('shape-edge')
  const edge=await h.diff('line-edge','shape-edge')
  ok(edge.max<=1, `все пиксели края без обводки: наибольшая разница с фигурой ${edge.max} ≤1`)
  const paint={on:true,mode:'linear',stops:[{id:'a'},{id:'b'}]}
  const props={'paint:fill:a.color':[0.1,0.3,1,1],'paint:fill:b.color':[1,0.2,0.3,1],'paint:fill:a.pos':0,'paint:fill:b.pos':1,'paint:fill.angle':23,'paint:fill.center':[0.5,0.5,0],'paint:fill.scale':0.8}
  for(const target of [id,shape]) {const c=await h.clip(target);await h.patch(target,{fillPaint:paint,props:{...c.props,...Object.fromEntries(Object.entries(props).map(([key,v])=>[key,{v,keys:[]}]))}})}
  await h.snap('shape-gradient'); await h.patch(shape,{hidden:true});await h.patch(id,{hidden:false});await h.snap('line-gradient')
  const colors=[]
  for(const [x,y] of [[300,280],[400,300],[500,320]]) {const a=await pixel('line-gradient',x,y),b=await pixel('shape-gradient',x,y);colors.push(Math.max(...a.map((v,i)=>Math.abs(v-b[i]))))}
  ok(colors.every(d=>d<=2),`одинаковая краска линии и фигуры в трёх точках: разницы ${colors} ≤2`)

  section('Залитый силуэт: маска по слою и эффект на фон')
  await h.reset([800,600]);id=await filled(curve,{strokeWidth:0})
  const target=await h.shape([0,1,0,1],[800,600])
  await h.patch(target,{matteFrom:{track:(await h.clip(id)).track,mode:'alpha',invert:false}});await h.snap('matte')
  const center=await pixel('matte',400,300),corner=await pixel('matte',100,100)
  ok(center[1]>=254&&center[0]<=1&&corner.slice(0,3).every(v=>v<=1),'маска «По слою» использует всю заливку, включая середину')
  await h.reset([800,600])
  await h.shape([1,0,0,1],[400,600],{position:[200,300,0]});await h.shape([0,0,1,1],[400,600],{position:[600,300,0]})
  id=await filled(curve,{strokeWidth:0});await h.fx(id,'gaussBlur',{amount:32})
  await h.ev(async id=>{const {setFxTarget}=await import('/src/lib/effects.ts');setFxTarget(id,'back')},id);await h.snap('back')
  ok(Math.abs((await h.clip(id)).props.fill.v[3]-0.15)<1e-6,'переключение на фон делает заливку полупрозрачной, как у фигуры')
  const mix=await pixel('back',400,300),clean=await pixel('back',300,100)
  ok(mix[0]>60&&mix[2]>60&&clean[0]>=254&&clean[2]<=1,`эффект на фон действует внутри залитого силуэта: центр ${mix}, снаружи ${clean}`)

  section('Самопересечения: петли восьмёрки и чёт-нечёт в перекрытии')
  await h.reset([800,600])
  const eight={points:[node(0,0,[-80,-100],[80,100]),node(200,0,[0,140],[0,-140]),node(0,0,[80,-100],[-80,100]),node(-200,0,[0,140],[0,-140])],closed:true}
  await filled(eight,{strokeWidth:0});await h.snap('eight');await h.png('v3-b4-eight')
  const lobes=await Promise.all([[300,300],[500,300]].map(([x,y])=>pixel('eight',x,y)))
  ok(lobes.every(p=>p[0]>=254),'обе петли восьмёрки залиты')
  await h.reset([800,600])
  const star={points:[0,2,4,1,3].map(i=>node(Math.cos(-Math.PI/2+i*Math.PI*2/5)*200,Math.sin(-Math.PI/2+i*Math.PI*2/5)*200)),closed:true}
  await filled(star,{strokeWidth:0});await h.snap('evenodd')
  const hole=await pixel('evenodd',400,300),tip=await pixel('evenodd',400,180)
  ok(hole[0]===0&&tip[0]>=254,`чёт-нечёт: двойное перекрытие пустое, одинарная лопасть залита (${hole[0]},${tip[0]})`)

  section('Старый проект и сохранение')
  await h.reset([800,600]);id=await h.add('Line',{path:curve,enter:null},{strokeWidth:8});await h.snap('legacy')
  const revived=await h.ev(async id=>{const {reviveClip}=await import('/src/lib/persist/doc.ts');const s=window.__editor.getState(),raw=JSON.parse(JSON.stringify(s.clips.find(c=>c.id===id)));delete raw.fillOn;delete raw.fillPaint;const c=reviveClip(raw,s.project);s.updateClip(id,c);return c},id)
  await h.snap('revived');ok(revived.fillOn===false,'старый замкнутый контур открывается без заливки');await h.same('legacy','revived','кадр старой линии прежний до байта')
})
