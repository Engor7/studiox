// Общий GPU-зонд A4–A4b: настоящий шейдер, координаты вершин и RGB в RGBA16F.
export const setupParticles = page => page.evaluate(async()=>{
 const T=await import('/node_modules/.vite/deps/three.js'),{FxRunner}=await import('/src/render/FxRunner.ts')
 const {pcg,hash01}=await import('/src/render/effects/noiseGlsl.ts')
 const renderer=new T.WebGLRenderer({canvas:new OffscreenCanvas(16,16)}),runner=new FxRunner(renderer)
 const def=window.__fx.EFFECTS.find(e=>e.type==='ascii'),defaults=Object.fromEntries(def.params.map(p=>[p.key,p.def]))
 let serial=0
 window.__a4={renderer,runner,def,frames:{},pcg,hash01,
 run(name,values={},config={}){
  const {W=960,H=540,pattern='square',frame=0,pointMask=0,unitPoints=false,probe=false,px=1,rect=[0,0,1,1],measure=false,probeStart=0,rawPoints=false,color,pointFrom=0,pointTo=0}=config
  const bytes=new Uint8Array(W*H*4)
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
   const q=x/W,r=y/H;let v=1,a=1
   if(pattern==='square')v=q>.35&&q<.65&&r>.35&&r<.65?1:0
   if(pattern==='spot')v=q>.47&&q<.53&&r>.45&&r<.55?1:0,a=v
   if(pattern==='steps')v=[.45,.6,.8,1][Math.min(3,Math.floor(q*4))]
   if(pattern==='black')v=0
   if(pattern==='gray')v=.35
   const i=(y*W+x)*4;bytes[i]=Math.round((color?.[0]??v)*255);bytes[i+1]=Math.round((color?.[1]??v)*255);bytes[i+2]=Math.round((color?.[2]??v)*255);bytes[i+3]=Math.round(a*255)
  }
  const tex=new T.DataTexture(bytes,W,H);tex.minFilter=tex.magFilter=T.LinearFilter;tex.needsUpdate=true
  const v={...defaults,style:11,autoLevels:0,cutoff:0,boost:0,bgMode:4,colorMode:0,mono:[1,1,1,1],pSplash:0,pSpeedPhase:frame/30,...values}
  const impl={...def,render(ctx,input,v,data){
   return def.render({...ctx,rect,points(vertex,fragment,uniforms,count,base){
    window.__a4.drawCount=count
    if(probe){
     vertex=`#define main originalMain\n${vertex}\n#undef main\nvoid main(){originalMain();int sampleId=gl_VertexID-${probeStart};if(sampleId<0||sampleId>=8192||vColor.a<=0.0){gl_Position=vec4(2.,2.,0.,1.);return;}vColor=vec4(gl_Position.xy,uint(gl_VertexID)>=BASE_COUNT?1.0:0.0,1.);vec2 p=vec2(sampleId%int(uSize.x),sampleId/int(uSize.x));gl_Position=vec4((p+0.5)/uSize*2.-1.,0.,1.);gl_PointSize=1.;}`
     fragment='in vec4 vColor;out vec4 o;void main(){o=vColor;}'
    }
    if(pointMask||unitPoints||pointTo)vertex=`#define main originalMain\n${vertex}\n#undef main\nvoid main(){originalMain();${pointMask?`if(gl_VertexID%${pointMask}!=0)gl_Position=vec4(2.,2.,0.,1.);`:''}${pointTo?`if(gl_VertexID<${pointFrom}||gl_VertexID>=${pointTo})gl_Position=vec4(2.,2.,0.,1.);`:''}${unitPoints?'gl_PointSize=1.0;vColor=vec4(1.0);':''}}`
    const img=ctx.points(vertex,fragment,uniforms,count,base);window.__a4.lastPoints=img
    return img
   }},input,v,data)
  }}
  renderer.resetState()
  const run=()=>runner.run('a4',String(++serial),[{def:impl,values:v}],{tex,x0:-W/2,y0:-H/2,x1:W/2,y1:H/2,opaque:false,frameSource:true},1,px,0,{frame,time:frame/30},{width:W,height:H})
  run()
  let ms
  if(measure){const gl=renderer.getContext();gl.finish();const start=performance.now();run();gl.finish();ms=performance.now()-start}
  const read=img=>{const raw=new Uint16Array(img.width*img.height*4);renderer.readRenderTargetPixels(img.rt,0,0,img.width,img.height,raw);return Float32Array.from(raw,T.DataUtils.fromHalfFloat)}
  this.frames[name]={W,H,raw:read(this.lastPoints),data:read(probe||rawPoints?this.lastPoints:runner.cache.get('a4').img)}
  tex.dispose();runner.endFrame(()=>true);return ms
 },
 delta(a,b){const A=this.frames[a].data,B=this.frames[b].data;let max=0;for(let i=0;i<A.length;i++)max=Math.max(max,Math.abs(A[i]-B[i]));return max},
 stats(name){const {W,H,data:d}=this.frames[name];let sum=0,area=0,xsum=0,ysum=0,out=[0,0,0,0],bands=[0,0,0]
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const a=d[(y*W+x)*4+3];sum+=a;area+=a>1/255;xsum+=a*x;ysum+=a*y
   if(x>W*.66)out[0]+=a;if(y>H*.66)out[1]+=a;if(x<W*.34)out[2]+=a;if(y<H*.34)out[3]+=a
   if(x>W*.66&&x<W*.96&&y>H*.25&&y<H*.75)bands[Math.min(2,Math.floor((x/W-.66)/.1))]+=a
  }return{sum,area,x:xsum/sum,y:ysum/sum,out,bands}
 },
 components(name){const {W,H,data:d}=this.frames[name],seen=new Uint8Array(W*H),areas=[[],[],[],[]]
  for(let i=0;i<seen.length;i++){if(seen[i]||d[i*4+3]<.015)continue
   const q=[i];seen[i]=1;let area=0,xs=0
   for(let j=0;j<q.length;j++){const k=q[j],x=k%W,y=Math.floor(k/W);area++;xs+=x
    for(const [dx,dy]of[[1,0],[-1,0],[0,1],[0,-1]]){const xx=x+dx,yy=y+dy,n=yy*W+xx;if(xx>=0&&xx<W&&yy>=0&&yy<H&&!seen[n]&&d[n*4+3]>=.015){seen[n]=1;q.push(n)}}
   }const band=Math.min(3,Math.floor(xs/area/W*4));areas[band].push(area)
  }return areas.map(a=>({count:a.length,median:a.sort((a,b)=>a-b)[Math.floor(a.length/2)]}))
 },
 }
})
