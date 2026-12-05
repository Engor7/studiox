// A2: площади и ранги в настоящем Chrome/Metal, затем слои, движение, интерфейс и экспорт.
import fs from 'node:fs'
import path from 'node:path'
import { finish, FIX, fixtures, hookPng, importFile, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 330) => page.waitForTimeout(ms)
const fxp = (id, key) => `fx:ascii:${id}.${key}`
const reset = (size = [640, 360], p = {}) => ev(({ size, p }) => {
  const S = window.__editor
  S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null })
  S.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background: '#000000', motionBlur: false, ...p })
  window.__playback.seek(0)
}, { size, p })
const rect = (color = [0.6, 0.6, 0.6, 1], size) => ev(({ color, size }) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newShapeClip(P, 0, { duration: 4 }, { size: [...(size ?? [P.width, P.height]), 0], fill: color, radius: 0, strokeWidth: 0 })
  S.getState().setSelection([]); S.getState().addClip(c); S.getState().setSelection([])
  return c.id
}, { color, size })
const addFx = (id, type = 'ascii') => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const setProp = (id, p, v, keys = []) => ev(({ id, p, v, keys }) => {
  const s = window.__editor.getState(), c = s.clips.find((c) => c.id === id)
  s.updateClip(id, { props: { ...c.props, [p]: { v, keys: keys.map(([f, v], i) => ({ id: `a2${p}${i}`, f, v, ease: { kind: 'linear' } })) } } })
}, { id, p, v, keys })
const setFx = async (id, fx, v) => { for (const k in v) await setProp(id, fxp(fx, k), v[k]) }
const snap = (name, n = 0) => ev(async ({ name, n }) => {
  const f = await window.__frame.framePixels(n)
  window.__snaps ??= {}; window.__snaps[name] = f
}, { name, n })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, cnt = 0
  for (let i = 0; i < A.length; i++) { const d = Math.abs(A[i] - B[i]); max = Math.max(max, d); cnt += d > 0 }
  return { max, cnt }
}, { a, b })

/** Отдельный FxRunner с тем же описанием эффекта. Чтение RGBA16F исключает дизеринг выхода сцены.
 * probe показывает реальные промежуточные цели, полученные перехватом passTo, без копии формулы эффекта. */
const rig = () => ev(async () => {
  const THREE = await import('/node_modules/.vite/deps/three.js')
  const { FxRunner } = await import('/src/render/FxRunner.ts')
  const { ensureAsciiFont, makeAtlas } = await import('/src/render/effects/ascii/atlas.ts')
  await ensureAsciiFont()
  const renderer = new THREE.WebGLRenderer({ canvas: new OffscreenCanvas(16, 16), antialias: false })
  const runner = new FxRunner(renderer)
  const def = window.__fx.EFFECTS.find((e) => e.type === 'ascii')
  const defaults = Object.fromEntries(def.params.map((p) => [p.key, p.def]))
  let serial = 0
  window.__ascii = { runner, renderer, defaults, frames: {}, makeAtlas, THREE,
    run(values = {}, config = {}) {
      const { W = 640, H = 320, color = [0.6, 0.6, 0.6, 1], gradient, probe = '', ramp, pattern, rect = [0, 0, 1, 1] } = config
      const bytes = new Uint8Array(W * H * 4)
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const c = pattern ? pattern[Math.floor(x / (W / pattern.length))] : gradient ? gradient.map((a, k) => a + (color[k] - a) * x / (W - 1)) : color
        const i = (y * W + x) * 4
        bytes[i] = Math.round(c[0] * c[3] * 255); bytes[i + 1] = Math.round(c[1] * c[3] * 255); bytes[i + 2] = Math.round(c[2] * c[3] * 255); bytes[i + 3] = Math.round(c[3] * 255)
      }
      const tex = new THREE.DataTexture(bytes, W, H)
      tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true
      const v = { ...defaults, autoLevels: 0, cutoff: 0, boost: 0, cols: 20, spacing: 0.5, ...values }
      let cells, tone
      const impl = { ...def, render(ctx, input, v, data) {
        const out = def.render({ ...ctx, rect, passTo(fragment, uniforms, w, h) {
          const img = ctx.passTo(fragment, uniforms, w, h)
          if (fragment.includes('uSamples')) cells = img
          if (fragment.includes('uBrightness')) tone = img
          return img
        } }, input, v, data)
        if (!probe) return out
        const table = probe === 'tone' ? tone : cells
        return ctx.pass(`uniform sampler2D uInput, uTable; uniform vec4 uRect; uniform vec2 uGrid;
          void main() { ivec2 p = ivec2(floor((vUv - uRect.xy) / uRect.zw * uGrid)) + 1;
          vec4 c = texelFetch(uTable, clamp(p, ivec2(0), textureSize(uTable, 0)-1), 0);
          o = ${probe === 'tone' ? 'vec4(c.rrr, 1.0)' : 'c'}; }`, { uInput: input, uTable: table, uRect: rect, uGrid: [Math.round(v.cols), Math.max(1, Math.round(v.cols * rect[3] * H / (rect[2] * W) * v.spacing))] })
      } }
      renderer.resetState()
      runner.run('a1', String(++serial), [{ def: impl, values: v, data: { ramp: ramp ?? ' .:-=+*#%@' } }], { tex, x0: -W / 2, y0: -H / 2, x1: W / 2, y1: H / 2, opaque: false, frameSource: true }, 1, 1, 0, { frame: 0, time: 0 }, { width: W, height: H })
      const target = runner.cache.get('a1').img.rt
      const raw = new Uint16Array(W * H * 4)
      renderer.readRenderTargetPixels(target, 0, 0, W, H, raw)
      const data = Float32Array.from(raw, THREE.DataUtils.fromHalfFloat)
      tex.dispose(); runner.endFrame(() => true)
      return { data, W, H, v }
    },
    save(name, values, config) { this.frames[name] = this.run(values, config) },
    stats(name) {
      const { data, W, H, v } = this.frames[name]
      let sum = [0, 0, 0, 0], max = 0
      const means = Array.from({ length: Math.round(v.cols) }, () => [0, 0])
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4
        for (let k = 0; k < 4; k++) sum[k] += data[i + k]
        max = Math.max(max, data[i]); const col = Math.min(means.length - 1, Math.floor(x * means.length / W))
        means[col][0] += data[i]; means[col][1]++
      }
      return { mean: sum.map((s) => s / (W * H)), max, cols: means.map(([s, n]) => s / n) }
    },
    diff(a, b) { const A = this.frames[a].data, B = this.frames[b].data; let max = 0; for (let i = 0; i < A.length; i++) max = Math.max(max, Math.abs(A[i] - B[i])); return max },
  }
})
const gpu = (name, values = {}, config = {}) => ev(({ name, values, config }) => window.__ascii.save(name, values, config), { name, values, config })
const stats = (name) => ev((n) => window.__ascii.stats(n), name)
const delta = (a, b) => ev(([a, b]) => window.__ascii.diff(a, b), [a, b])
const sample = (name, x, y = 100) => ev(({ name, x, y }) => { const f = window.__ascii.frames[name]; return Array.from(f.data.slice((y * f.W + x) * 4, (y * f.W + x) * 4 + 4)) }, { name, x, y })
const closeTo = (a, b, e = 1 / 255) => Math.abs(a - b) <= e


const styles = ['Блоки', 'Брайль', 'Точки', 'Дизеринг', 'Кирпичики', 'Плитки']
const mono = { colorMode: 0, mono: [1, 1, 1, 1], bgMode: 1 }
const meanCell = (name, col = 5) => ev(({name,col}) => {
  const f = window.__ascii.frames[name], step = f.W / f.v.cols
  let sum = 0, n = 0
  for(let y=step;y<step*2;y++)for(let x=step*col;x<step*(col+1);x++){sum+=f.data[(y*f.W+x)*4];n++}
  return sum/n
}, {name,col})
try {
  await rig()
  section('Пять плотностей блоков, независимые точки брайля, площадь полутонового круга')
  const blockAreas=[]
  for(const y of [0,0.3,0.5,0.7,1]) {
    await gpu('blocks',{style:5,...mono},{W:1280,H:640,color:[y,y,y,1]})
    blockAreas.push(await meanCell('blocks'))
  }
  ok(blockAreas.every((v,i)=>Math.abs(v-i/4)<0.03),`блоки: 0/25/50/75/100% площади: ${blockAreas}`)
  ok((await stats('blocks')).mean[0]===1,'полный блок — сплошной цвет без щелей')
  const braille=[]
  for(let n=0;n<=8;n++) {
    await gpu('braille',{style:6,...mono},{W:1280,H:640,color:[n/8,n/8,n/8,1]})
    braille.push(await ev(()=>{
      const f=window.__ascii.frames.braille,step=f.W/f.v.cols,out=[]
      const rows=Math.round(f.v.cols*f.H/f.W*.5),h=f.H/rows
      for(let j=0;j<4;j++)for(let i=0;i<2;i++)out.push(f.data[(Math.floor(h*(1+(j+.5)/4))*f.W+Math.floor(step*(5+(i+.5)/2)))*4]>.9)
      return out.filter(Boolean).length
    }))
  }
  ok(braille.every((v,i)=>v===i),`брайль: 2×4 центра, от 0 до 8 горящих: ${braille}`)
  await gpu('brailleDetail',{style:6,...mono},{W:1280,H:640,pattern:Array.from({length:40},(_,i)=>i%2?[0,0,0,1]:[1,1,1,1])})
  const detail=await ev(()=>{
    const f=window.__ascii.frames.brailleDetail,out=[]
    for(let j=0;j<4;j++)for(let i=0;i<2;i++)out.push(f.data[((128+j*32+16)*f.W+320+i*32+16)*4])
    return out
  })
  ok(detail.every((v,i)=>i%2?v===0:v===1),`брайль читает восемь своих текселей, левый столбец белый, правый чёрный: ${detail}`)
  const dotAreas=[]
  for(const y of [.1,.25,.5,.75,1]) {
    await gpu('dots',{style:7,...mono},{W:1280,H:640,color:[y,y,y,1]})
    const actual=await meanCell('dots'),r=.68*Math.sqrt(Math.round(y*255)/255),r2=r*r
    const overlap=r>.5?r2*Math.acos(.5/r)-.5*Math.sqrt(r2-.25):0
    dotAreas.push({y,actual,expected:Math.PI*r2-4*overlap})
  }
  // Пиксельное сглаживание окружности: при шаге 64 px ошибка площади ограничена полосой шириной 1 px вдоль контура.
  ok(dotAreas.every(v=>Math.abs(v.actual-v.expected)<.015),`точки: πr² с вычетом пересечения соседей: ${JSON.stringify(dotAreas)}`)

  section('Дизеринг: два цвета, доля и период')
  const dithers=[]
  for(let mode=0;mode<3;mode++) {
    const areas=[]
    for(const y of [.125,.25,.5,.75,.875]) {
      await gpu('dither',{style:8,dither:mode,...mono,cols:64},{W:1024,H:512,color:[y,y,y,1]})
      areas.push((await stats('dither')).mean[0])
    }
    const periodic=await ev((mode)=>{
      const f=window.__ascii.frames.dither,s=f.W/f.v.cols,side=mode===0?4:8
      let other=0,period=0,colors=new Set()
      for(let y=0;y<24;y++)for(let x=0;x<48;x++){
        const p=(x,y)=>f.data[(Math.floor((y+.5)*s)*f.W+Math.floor((x+.5)*s))*4]
        colors.add(p(x,y));period+=p(x,y)!==p(x+side,y);other+=p(x,y)!==p(x+1,y)
      }
      return {period,other,colors:[...colors]}
    },mode)
    dithers.push({mode,areas,...periodic})
  }
  ok(dithers.every(v=>v.areas.every((a,i)=>Math.abs(a-[.125,.25,.5,.75,.875][i])<=1/16)&&v.colors.every(c=>c===0||c===1)),`три вида: два цвета, доля яркости ±1/16: ${JSON.stringify(dithers)}`)
  ok(dithers[0].period===0&&dithers[1].period===0&&dithers[2].period>100,'период Байера 4/8, шум не повторяется через 8 клеток')
  await gpu('bayer8',{style:8,dither:1,...mono,cols:64},{W:1024,H:512,color:[.07,.07,.07,1]})
  const period8=await ev(()=>{const f=window.__ascii.frames.bayer8;let four=0,eight=0;for(let y=0;y<24;y++)for(let x=0;x<48;x++){const p=(x,y)=>f.data[((y*16+8)*f.W+x*16+8)*4];four+=p(x,y)!==p(x+4,y);eight+=p(x,y)!==p(x+8,y)}return {four,eight}})
  ok(period8.four>0&&period8.eight===0,'Байер 8 на 7% имеет именно период 8, а не 4')

  section('Пластик, палитра и плитки')
  await gpu('bricks',{style:9,colorMode:1,bgMode:1},{W:1280,H:640,color:[.8,.15,.1,1]})
  const brick=await ev(()=>{
    const f=window.__ascii.frames.bricks,s=f.W/f.v.cols
    const lum=(x,y)=>{const i=(Math.floor(y)*f.W+Math.floor(x))*4;return .299*f.data[i]+.587*f.data[i+1]+.114*f.data[i+2]}
    let repeat=0
    for(let y=64;y<128;y++)for(let x=128;x<192;x++)for(let k=0;k<4;k++)repeat=Math.max(repeat,Math.abs(f.data[(y*f.W+x)*4+k]-f.data[(y*f.W+x+64)*4+k]))
    return {repeat,light:lum(160-8,96-8),shadow:lum(160+8,96+8),gap:lum(128,96),face:lum(140,96)}
  })
  ok(brick.repeat===0&&brick.light>brick.shadow&&brick.gap<brick.face*.2,`кирпичик: точный шаг, блик ярче тени, тёмная щель: ${JSON.stringify(brick)}`)
  const palette=await ev(async()=>{
    const {BRICKS,rgb}=await import('/src/render/effects/ascii/palettes.ts'),a=window.__ascii
    const colors=BRICKS.map(h=>[...rgb(h),1]);a.save('brickPalette',{style:9,cols:32,bgMode:1,colorMode:1,boost:0},{W:2048,H:1024,pattern:colors})
    const f=a.frames.brickPalette,used=new Set();let max=0
    // Плоская часть пластика вне выступа и фаски: свет здесь постоянен 0.85; считаем базовые цвета, а не оттенки освещения.
    for(let x=0;x<32;x++){
      const i=(96*f.W+x*64+11)*4,got=Array.from(f.data.slice(i,i+3));used.add(got.join(','))
      for(let k=0;k<3;k++)max=Math.max(max,Math.abs(got[k]-colors[x][k]*.85))
    }
    return {count:used.size,max}
  })
  ok(palette.count===32&&palette.max<=1/255,`все 32 базовых цвета пластика сохранены ±1 уровень: ${JSON.stringify(palette)}`)
  await gpu('brickLift',{style:9,colorMode:1,bgMode:1,brightness:100},{W:1280,H:640,color:[0,0,0,1]})
  const lifted=await sample('brickLift',139,96)
  await gpu('brickMono',{style:9,...mono,brightness:0},{W:1280,H:640,color:[.5,.5,.5,1]})
  const monoBrick=await sample('brickMono',139,96)
  ok(lifted.slice(0,3).every((v,i)=>Math.abs(v-[115,123,128][i]/255*.85)<=1/255)&&Math.abs(monoBrick[0]-128/255*.85)<=1/255,'тон кирпичиков: яркость поднимает чёрный в серый пластик, один цвет следует тону ±1 уровень')
  for(const gap of [0,.5,1])await gpu(`tiles${gap}`,{style:10,...mono,bgMode:4,tileGap:gap,tileSoft:0,tileAccent:0,tileFlip:0},{W:1280,H:640,color:[.5,.5,.5,1]})
  const gaps=await ev(()=>[0,.5,1].map(g=>{
    const f=window.__ascii.frames[`tiles${g}`];let n=0
    for(let i=0;i<f.data.length;i+=4)n+=f.data[i+3]>.01
    return n/(f.W*f.H)
  }))
  ok(gaps[0]===1&&gaps[1]<.6&&gaps[1]>gaps[2],`плитки: при 0 нет щелей, 50% и 100% расширяют их: ${gaps}`)
  const inks=[]
  for(const [ink,y] of [[0,.3],[0,.8],[1,.8],[2,.3]]){
    await gpu('ink',{style:10,colorMode:1,bgMode:1,tileInk:ink,tileSoft:0,tileGap:0,tileAccent:0,tileFlip:0},{W:1280,H:640,color:[y,y,y,1]})
    inks.push(await ev(()=>{
      const f=window.__ascii.frames.ink;let min=1,max=0
      for(let y=100;y<170;y++)for(let x=320;x<384;x++){const a=f.data[(y*f.W+x)*4];min=Math.min(min,a);max=Math.max(max,a)}return {min,max}
    }))
  }
  ok(inks[0].max>.95&&inks[1].min<.05&&inks[2].max>.95&&inks[3].min<.05,`авто/белый/чёрный: ${JSON.stringify(inks)}`)
  await gpu('noAccent',{style:10,colorMode:1,bgMode:1,tileGap:0,tileInk:1,tileAccent:0,tileFlip:0},{W:1280,H:640,color:[.45,.45,.45,1]})
  const accent=await ev(()=>{const f=window.__ascii.frames.noAccent;let delta=0;for(let i=0;i<f.data.length;i+=4)delta=Math.max(delta,Math.abs(f.data[i]-f.data[i+1]),Math.abs(f.data[i+1]-f.data[i+2]));return delta})
  ok(accent===0,'цветные и обратные буквы 0: все буквы одного ахроматического цвета')
  await gpu('accent',{style:10,colorMode:1,bgMode:1,tileGap:0,tileInk:1,tileAccent:1,tileFlip:0},{W:1280,H:640,color:[.45,.45,.45,1]})
  await gpu('flip',{style:10,colorMode:1,bgMode:1,tileGap:0,tileInk:1,tileAccent:0,tileFlip:1},{W:1280,H:640,color:[.45,.45,.45,1]})
  const accents=await ev(()=>{
    const a=window.__ascii.frames.accent.data,f=window.__ascii.frames.flip.data,n=window.__ascii.frames.noAccent.data
    let colored=0,reversed=0,plainMin=1
    for(let i=0;i<a.length;i+=4){colored+=Math.max(a[i],a[i+1],a[i+2])-Math.min(a[i],a[i+1],a[i+2])>.1;reversed+=f[i]<.1;plainMin=Math.min(plainMin,n[i])}
    return {colored,reversed,plainMin}
  })
  ok(accents.colored>0&&accents.reversed>0&&accents.plainMin>.44,`редкие цветные и обратные буквы включаются независимо: ${JSON.stringify(accents)}`)
  await gpu('tileCut',{style:10,colorMode:1,bgMode:1,tileGap:0,tileInk:1,tileAccent:0,tileFlip:0,cutoff:.6},{W:1280,H:640,color:[.45,.45,.45,1]})
  const tileCut=await ev(()=>{const f=window.__ascii.frames.tileCut;let max=0;for(let i=0;i<f.data.length;i+=4)max=Math.max(max,Math.abs(f.data[i]-115/255));return max})
  await gpu('tilePaper',{style:10,colorMode:1,bgMode:2,tileGap:0,tileInk:2,tileAccent:0,tileFlip:0,cutoff:.6},{W:1280,H:640,color:[.8,.8,.8,1]})
  const paperInk=await ev(()=>{const f=window.__ascii.frames.tilePaper;let min=1;for(let i=0;i<f.data.length;i+=4)min=Math.min(min,f.data[i]);return min})
  ok(tileCut<=1/255&&paperInk<.05,'отсечение теней скрывает буквы, сохраняя плитку; на светлом фоне плотные буквы остаются')

  section('Детали, мелкая сетка, движение и нейтральность каждого стиля')
  const fine=[], moved=[], flickered=[], neutral=[]
  for(let style=5;style<=10;style++) {
    const common={style,...mono,cols:20,tileAccent:0,tileFlip:0}
    await gpu('base',common,{W:1280,H:640,color:[.52,.52,.52,1]})
    await gpu('shift',{...common,mX:16},{W:1280,H:640,color:[.52,.52,.52,1]})
    moved.push(await ev(()=>{
      const a=window.__ascii.frames.base,b=window.__ascii.frames.shift;let max=0,diff=0
      for(let y=128;y<512;y++)for(let x=128;x<1152;x++)for(let k=0;k<4;k++){
        max=Math.max(max,Math.abs(a.data[(y*a.W+x-16)*4+k]-b.data[(y*a.W+x)*4+k]));diff+=a.data[(y*a.W+x)*4+k]!==b.data[(y*a.W+x)*4+k]
      }return {max,diff}
    }))
    await gpu('flicker',{...common,mFlicker:1,mFlickerRate:4,mFlickerRatePhase:2.3},{W:1280,H:640,color:[.52,.52,.52,1]})
    await gpu('flicker2',{...common,mFlicker:1,mFlickerRate:4,mFlickerRatePhase:2.3},{W:1280,H:640,color:[.52,.52,.52,1]})
    flickered.push({changed:await delta('base','flicker'),repeat:await delta('flicker','flicker2')})
    await gpu('none',{...common,mix:0})
    await gpu('tiny',{...common,mix:.0001})
    await gpu('off',{...common,mDriftX:0,mDriftY:0,mX:0,mY:0,mJitter:0,mFlicker:0},{W:1280,H:640,color:[.52,.52,.52,1]})
    neutral.push({zero:await delta('base','off'),tiny:await delta('none','tiny')})
    const means=[]
    for(const W of [800,792,400]){
      await gpu('fine',{...common,cols:400},{W,H:400,color:[.52,.52,.52,1]})
      means.push((await stats('fine')).mean[0])
    }
    fine.push(means)
  }
  ok(moved.every(v=>v.max<=1/255&&v.diff>1000),`сдвиг каждого стиля на 16 px совпал с переносом растра ±1 уровень: ${JSON.stringify(moved)}`)
  ok(flickered.every(v=>v.changed>.01&&v.repeat===0),`мерцание шести стилей заметно и детерминировано: ${JSON.stringify(flickered)}`)
  ok(neutral.every(v=>v.zero===0&&v.tiny<=1/255),'все стили: нулевые настройки тождественны, сила 0,0001 ±1 уровень')
  // Здесь сравнивается интеграл периодического рисунка, а не отдельные границы при изменении разрешения.
  ok(fine.every(v=>Math.abs(v[0]-v[1])<1/255&&Math.abs(v[0]-v[2])<1/255),`400 колонок: 99%/100% ±1 уровень, усреднение до 1 px без муара: ${JSON.stringify(fine)}`)

  section('Настоящие слои: фон, поверх картинки, маска, 3D, экспорт')
  const captureExport=async(frames)=>ev(async(frames)=>{
    const proto=Object.getPrototypeOf(window.__comp),orig=proto.render,fps=window.__editor.getState().project.fps,got=new Map()
    proto.render=function(sc){const r=orig.call(this,sc),n=Math.round(sc.time*fps);if(this!==window.__comp&&frames.includes(n)&&sc.supersample!==undefined){const gl=this.gl;gl.bindFramebuffer(gl.FRAMEBUFFER,null);const data=new Uint8Array(sc.W*sc.H*4);gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,data);this.three.resetState();got.set(n,data)}return r}
    try{const s=window.__editor.getState();await window.__exporter.startExport({project:s.project,clips:s.clips,assets:s.assets,subjects:s.subjects,format:'mp4',quality:'max',supersample:false,onProgress:()=>{}}).promise}finally{proto.render=orig}
    const out=[]
    for(const n of frames){const a=got.get(n),b=(await window.__frame.framePixels(n)).data;let cnt=0;if(a)for(let i=0;i<a.length;i++)cnt+=a[i]!==b[i];out.push({n,missing:!a,cnt})}return out
  },frames)
  const invariants=[]
  for(let style=5;style<=10;style++){
    await reset()
    const id=await rect([.52,.32,.12,1])
    await snap('original')
    const fx=await addFx(id)
    await setFx(id,fx,{style,cols:40,autoLevels:0,cutoff:0,...mono})
    await setFx(id,fx,{mix:0});await snap('zero')
    const zero=(await diff('original','zero')).cnt
    await setFx(id,fx,{mix:1,bgMode:4});await snap('transparent')
    await setFx(id,fx,{overlay:1,underlay:0,glyphOp:1});await snap('over0')
    const over0=(await diff('transparent','over0')).max
    await setFx(id,fx,{underlay:.5});await snap('overHalf')
    const overlay=(await diff('over0','overHalf')).cnt
    await setFx(id,fx,{overlay:0,bgMode:1})
    const mask=await ev(({id,fx})=>window.__layerMasks.addMask(id,'rect',{w:640,h:360},fx),{id,fx})
    await snap('masked')
    const outside=await ev(()=>{
      const a=window.__snaps.masked,b=window.__snaps.original;let max=0
      for(let y=0;y<360;y++)for(let x=0;x<640;x++)if(x<155||x>485||y<85||y>275){const i=((359-y)*640+x)*4;for(let k=0;k<4;k++)max=Math.max(max,Math.abs(a.data[i+k]-b.data[i+k]))}return max
    })
    await ev(({id,mask})=>window.__layerMasks.removeMask(id,mask),{id,mask})
    await snap('flat')
    await setProp(id,'rotation',[15,28,5]);await snap('rotated')
    const rotate=(await diff('flat','rotated')).cnt
    await setProp(id,'rotation',[0,0,0]);await snap('unrotated')
    const undoRotate=(await diff('flat','unrotated')).cnt
    await setFx(id,fx,{mDriftX:11,mFlicker:.7,mFlickerRate:5,mSoft:.8})
    await snap('frame3',3);await snap('far',100);await snap('jump',3);const jump=(await diff('frame3','jump')).cnt
    await ev((id)=>window.__editor.getState().updateClip(id,{out:.3}),id)
    const exported=await captureExport([0,3,8])
    invariants.push({style,zero,over0,overlay,outside,rotate,undoRotate,jump,exported})
  }
  ok(invariants.every(v=>v.zero===0&&v.over0===0&&v.overlay>1000),'шесть стилей: сила 0 до байта; прозрачный фон = наложение без подложки, видимость подложки работает')
  ok(invariants.every(v=>v.outside===0&&v.rotate>1000&&v.undoRotate===0),'шесть стилей: снаружи маски до байта, 3D меняет проекцию, обратный поворот возвращает кадр')
  ok(invariants.every(v=>v.jump===0&&v.exported.every(f=>!f.missing&&f.cnt===0)),`шесть стилей: прыжки и экспорт с движением до байта: ${JSON.stringify(invariants.map(({style,exported})=>({style,exported})))}`)

  await reset([960,540])
  const text=await ev(()=>{const s=window.__editor.getState();s.addText({text:'ASCII',duration:1},{fontSize:250,textColor:[1,1,1,1]});return window.__editor.getState().clips.at(-1).id})
  await setProp(text,'position',[480,270,0])
  const tf=await addFx(text),texts=[]
  for(let style=5;style<=10;style++){
    await setFx(text,tf,{style,cols:50,bgMode:4,...mono,autoLevels:0})
    await setFx(text,tf,{bgMode:4})
    await snap('text')
    texts.push(await ev(()=>{const {data,W,H}=window.__snaps.text;let outside=0,lit=0;for(let y=0;y<H;y++)for(let x=0;x<W;x++){const v=data[((H-1-y)*W+x)*4];lit+=v>64;if(x<50||x>910||y<70||y>470)outside+=v>0}return {outside,lit}}))
  }
  ok(texts.every(v=>v.outside===0&&v.lit>1000),`шесть стилей на прозрачном тексте, за силуэтом пусто: ${JSON.stringify(texts)}`)
  await hookPng(page,0,path.join(OUT,'v2-a2-text.png'))

  await reset([800,400])
  const small=await rect([.52,.52,.52,1]),sf=await addFx(small),scales=[]
  for(let style=5;style<=10;style++){
    await setFx(small,sf,{style,cols:400,autoLevels:0,cutoff:0,...mono})
    const means=[]
    for(const scale of [1,.99]){
      await setProp(small,'scale',[scale,scale,1]);await snap('scale')
      means.push(await ev(()=>{const f=window.__snaps.scale;let sum=0,n=0;for(let y=100;y<300;y++)for(let x=100;x<700;x++){sum+=f.data[(y*f.W+x)*4];n++}return sum/n}))
    }
    scales.push(Math.abs(means[0]-means[1]))
  }
  ok(scales.every(v=>v<1),`настоящий масштаб слоя 99%/100%, 400 колонок: средняя яркость ±1 уровень: ${scales}`)
  await ev(()=>window.__editor.setState({stageView:{scale:.5,ox:0,oy:0},previewQuality:.25}));await wait()
  const preview=await ev(()=>({W:window.__comp.W,H:window.__comp.H}))
  ok(preview.W===200&&preview.H===100,`настоящий холст в превью ¼: ${JSON.stringify(preview)}`)
  await shot('v2-a2-quarter-ui')
  await ev(()=>window.__editor.setState({previewQuality:1}))

  section('Карточка мышью, отмена, ключи, папка, разрез, копия и перезагрузка')
  await reset()
  const id=await rect([.7,.4,.2,1]),fx=await addFx(id)
  await ev((id)=>window.__editor.getState().setSelection([id]),id)
  await wait()
  const ui=[]
  for(let style=5;style<=10;style++){
    await page.locator(`[data-ascii-style="${style}"]`).click()
    ui.push(await page.locator(`[data-prop="${fxp(fx,'spacing')}"]`).count()===0)
    if(style===8){await page.getByRole('button',{name:'Сетка',exact:true}).and(page.locator(':not([data-fx-add])')).click();await page.locator(`[data-prop="${fxp(fx,'dither')}"] select`).selectOption({label:'Шум'});await shot('v2-a2-dither-card')}
  }
  ok(ui.every(Boolean)&&await page.getByRole('button',{name:'Плитки',exact:true}).count()===1,'мышью выбираются все стили, Расстояние скрыто, свои настройки только у нужного стиля')
  await page.getByRole('button',{name:'Плитки',exact:true}).click()
  const field=page.locator(`aside [data-prop="${fxp(fx,'tileGap')}"]`)
  await snap('gapBefore');await wait()
  await field.locator('[data-numfield]').click();await field.locator('input').fill('60');await field.locator('input').press('Enter');await snap('gapAfter');await wait()
  await page.keyboard.press('Meta+KeyZ');await snap('gapUndo')
  ok((await diff('gapBefore','gapAfter')).cnt>1000&&(await diff('gapBefore','gapUndo')).cnt===0,'зазор через настоящее поле, одна отмена возвращает кадр до байта')
  await shot('v2-a2-tiles-card')
  await setProp(id,fxp(fx,'tileGap'),.3,[[0,.1],[30,.6]])
  await setProp(id,fxp(fx,'mDriftX'),12,[[0,0],[30,24],[90,8]])
  await setFx(id,fx,{cols:40,mFlicker:.5,mFlickerRate:4,mSoft:.6})
  await ev((id)=>{window.__editor.getState().setSelection([id]);window.__groups.groupSelection()},id)
  await snap('folderFrame',20)
  const before=await ev(()=>Array.from(window.__snaps.folderFrame.data))
  await ev(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('a2-ascii-stage',{create:true});await window.__folder.saveTo(dir);await window.__folder.openFrom(dir)})
  const after=await ev(async()=>Array.from((await window.__frame.framePixels(20)).data))
  ok(before.every((v,i)=>v===after[i]),'плитки в группе: настоящая OPFS сохраняет ключи новых параметров и кадр до байта')
  await ev(()=>window.__persist.flush());await page.reload()
  await page.waitForFunction(()=>!!window.__editor&&!!window.__frame&&!!window.__fx&&!!window.__folder);await wait(500)
  const reloaded=await ev(async()=>Array.from((await window.__frame.framePixels(20)).data))
  ok(before.every((v,i)=>v===reloaded[i]),'перезагрузка: плитки, ключи и движение до байта')
  for(const n of [20,59,60,61])await snap(`cutBefore${n}`,n)
  await ev((id)=>window.__cuts.splitAt(2,id),id)
  let cuts=0
  for(const n of [20,59,60,61]){await snap(`cutAfter${n}`,n);cuts+=(await diff(`cutBefore${n}`,`cutAfter${n}`)).cnt}
  const copy=await ev((id)=>{const s=window.__editor.getState(),c=s.clips.find(c=>c.id===id),copy=window.__project.cloneClip(c);s.setSelection([]);s.addClip(copy);s.updateClip(id,{hidden:true});return copy.id},id)
  await snap('copy',20)
  ok(cuts===0&&(await diff('cutBefore20','copy')).cnt===0,'разрез и копия: новые параметры и скорость с ключами без скачка до байта')

  section('Глазами: фото и настоящее видео, 60/130/400 колонок')
  const {video}=fixtures()
  const contact=async(items,name,columns=3,thumb=[640,360])=>{
    const bytes=await ev(async({items,columns,thumb})=>{
      const cv=new OffscreenCanvas(columns*thumb[0],Math.ceil(items.length/columns)*(thumb[1]+24)),c=cv.getContext('2d');c.fillStyle='#111116';c.fillRect(0,0,cv.width,cv.height)
      for(let n=0;n<items.length;n++){
        const item=items[n],b=await createImageBitmap(new Blob([new Uint8Array(item.bytes)])),x=n%columns*thumb[0],y=Math.floor(n/columns)*(thumb[1]+24)
        const k=Math.min(thumb[0]/b.width,thumb[1]/b.height);c.drawImage(b,x+(thumb[0]-b.width*k)/2,y+24+(thumb[1]-b.height*k)/2,b.width*k,b.height*k);b.close();c.fillStyle='#fff';c.font='14px sans-serif';c.fillText(item.label,x+8,y+17)
      }
      return Array.from(new Uint8Array(await(await cv.convertToBlob()).arrayBuffer()))
    },{items,columns,thumb})
    fs.writeFileSync(path.join(OUT,`${name}.png`),Buffer.from(bytes))
  }
  // Передаём между Node и Chrome только миниатюры: массивы полноразмерных PNG раздувают JSON в несколько гигабайт.
  const thumbnail=async(n=0,size=[640,360])=>ev(async({n,size})=>{
    const {data,W,H}=await window.__frame.framePixels(n),full=new OffscreenCanvas(W,H),g=full.getContext('2d'),flip=new Uint8ClampedArray(data.length)
    for(let y=0;y<H;y++)flip.set(data.subarray((H-1-y)*W*4,(H-y)*W*4),y*W*4)
    g.putImageData(new ImageData(flip,W,H),0,0)
    const cv=new OffscreenCanvas(...size),c=cv.getContext('2d'),k=Math.min(size[0]/W,size[1]/H)
    c.fillStyle='#000';c.fillRect(0,0,...size);c.drawImage(full,(size[0]-W*k)/2,(size[1]-H*k)/2,W*k,H*k)
    return Array.from(new Uint8Array(await(await cv.convertToBlob()).arrayBuffer()))
  },{n,size})
  for(const [media,file,size,frame] of [['photo',path.join(FIX,'photo.jpg'),[1920,1080],0],['video',video,[540,960],16]]){
    await reset(size);await importFile(page,file,1)
    const cid=await ev(()=>window.__editor.getState().clips[0].id),cfx=await addFx(cid),items=[]
    await ev((cid)=>window.__editor.getState().setSelection([cid]),cid)
    for(let style=5;style<=10;style++)for(const cols of [60,130,400]){
      await setFx(cid,cfx,{style,cols,autoLevels:1,bgMode:style===10?3:0,bgColor:[250/255,250/255,249/255,1]})
      items.push({label:`${styles[style-5]} · ${cols}`,bytes:await thumbnail(frame)})
      if(cols===130)await hookPng(page,frame,path.join(OUT,`v2-a2-${media}-${style}.png`))
    }
    await contact(items,`v2-a2-${media}-contact`)
    if(media==='photo'){
      const strip=[]
      for(const style of [6,7,9]){
        await setFx(cid,cfx,{style,cols:100,bgMode:0,mDriftX:10,mDriftY:-6,mFlicker:.5,mFlickerRate:5,mSoft:.8})
        for(let frame=0;frame<12;frame++)strip.push({label:`${styles[style-5]} · кадр ${frame*2}`,bytes:await thumbnail(frame*2,[360,203])})
      }
      await contact(strip,'v2-a2-motion-strip',4,[360,203])
      await setFx(cid,cfx,{style:10,cols:130,mDriftX:0,mDriftY:0,mFlicker:0,bgMode:3})
      await page.locator(`[data-effect="${cfx}"]`).scrollIntoViewIfNeeded();await shot('v2-a2-photo-ui')
      await page.getByRole('button',{name:'Плитки',exact:true}).click();await page.getByRole('button',{name:'Цвет',exact:true}).click()
      await page.locator(`[data-prop="${fxp(cfx,'bgColor')}"]`).scrollIntoViewIfNeeded();await shot('v2-a2-card-scrolled')
      await page.setViewportSize({width:1024,height:900});await shot('v2-a2-small-ui');await page.setViewportSize({width:1512,height:1100})
      const quality=[]
      for(let style=5;style<=10;style++){
        await setFx(cid,cfx,{style,cols:130,bgMode:0})
        quality.push(await ev(async()=>{
          const s=window.__editor.getState();s.setProject({quality:1});const a=await window.__frame.framePixels(0);s.setProject({quality:2});const b=await window.__frame.framePixels(0);s.setProject({quality:1});let sa=0,sb=0;for(let i=0;i<a.data.length;i+=4)sa+=a.data[i];for(let i=0;i<b.data.length;i+=4)sb+=b.data[i];return {a:[a.W,a.H],b:[b.W,b.H],delta:Math.abs(sa/(a.W*a.H)-sb/(b.W*b.H))}
        }))
      }
      ok(quality.every(v=>v.b[0]===v.a[0]*2&&v.delta<1),`шесть стилей: Full HD/4K сохраняют сетку и среднюю яркость ±1 уровень: ${JSON.stringify(quality)}`)
    } else {
      await setFx(cid,cfx,{style:9,cols:60,mDriftX:8,mFlicker:.4,mFlickerRate:5});await ev((cid)=>window.__editor.getState().updateClip(cid,{out:.3}),cid)
      const ex=await captureExport([0,3,8]);ok(ex.every(v=>!v.missing&&v.cnt===0),'настоящее видео с кирпичиками и движением: экспорт до байта')
      await shot('v2-a2-video-ui')
    }
  }

  ok(errors.length===0,'нет ошибок консоли')
} finally {
  await ev(()=>{window.__ascii?.runner.dispose();window.__ascii?.renderer.dispose()}).catch(()=>{})
  await app.close()
}
finish()
