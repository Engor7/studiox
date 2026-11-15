/// Независимая разметка и жесты C2. В приложение не импортируется.
export type Entry = { id: string; image: string; mask: string; object: number; binary?: boolean }
export async function truth(entry: Entry) {
 const bitmap=await createImageBitmap(await(await fetch(`/e2e/fixtures/cut/${entry.mask}`)).blob())
 const w=bitmap.width,h=bitmap.height,ctx=new OffscreenCanvas(w,h).getContext('2d')!
 ctx.drawImage(bitmap,0,0);bitmap.close()
 const rgba=ctx.getImageData(0,0,w,h).data,gt=new Uint8Array(w*h),rgb=[128*(entry.object&1),128*((entry.object>>1)&1),128*((entry.object>>2)&1)]
 let x0=w,y0=h,x1=0,y1=0,area=0
 for(let i=0;i<gt.length;i++)if(entry.binary?rgba[i*4]>=128:rgb.every((c,j)=>rgba[i*4+j]===c)){gt[i]=1;area++;x0=Math.min(x0,i%w);x1=Math.max(x1,i%w);y0=Math.min(y0,Math.floor(i/w));y1=Math.max(y1,Math.floor(i/w))}
 return {w,h,gt,area,x0,y0,x1,y1}
}

// Внешний контур пиксельной разметки. Направленные рёбра обходятся по границе, просветы не заполняют GT.
export async function outline(entry: Entry, cut = false) {
 const {w,h,gt,x0,y0,x1,y1}=await truth(entry)
 const edges=new Map<number,number[]>(),W=w+1
 const edge=(a:number,b:number)=>edges.set(a,[...(edges.get(a)??[]),b])
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(gt[y*w+x]){
  const p=y*W+x
  if(!y||!gt[(y-1)*w+x])edge(p,p+1)
  if(x===w-1||!gt[y*w+x+1])edge(p+1,p+W+1)
  if(y===h-1||!gt[(y+1)*w+x])edge(p+W+1,p+W)
  if(!x||!gt[y*w+x-1])edge(p+W,p)
 }
 let longest:number[]=[]
 while(edges.size){const first=edges.keys().next().value!,path=[first];let p=first
  do{const next=edges.get(p);if(!next?.length)break;const q=next.pop()!;if(!next.length)edges.delete(p);p=q;path.push(p)}while(p!==first&&path.length<w*h*4)
  if(path.length>longest.length)longest=path
 }
 const cx=(x0+x1)/2,cy=(y0+y1)/2
 const stride=Math.max(1,Math.floor(longest.length/120))
 const points=longest.filter((_,i)=>i%stride===0).map((p,i)=>({x:Math.max(.001,Math.min(.999,(cx+(p%W-cx)*1.1+Math.sin(i*17)*8)/w)),y:Math.max(.001,Math.min(.999,(cy+(Math.floor(p/W)-cy)*1.1+Math.cos(i*13)*8)/h))}))
 if(cut){
  // Срезать справа ровно 10% площади разметки, независимо от формы предмета.
  let count=0,limit=x1
  for(let x=x1;x>=x0;x--){for(let y=y0;y<=y1;y++)count+=gt[y*w+x];if(count>=gt.reduce((a,b)=>a+b,0)*.1){limit=x;break}}
  for(const p of points)p.x=Math.min(p.x,limit/w)
 }
 return {points,bounds:{x0:x0/w,y0:y0/h,x1:(x1+1)/w,y1:(y1+1)/h}}
}

export async function metric(entry: Entry) {
 const {w,h,gt}=await truth(entry)
 const root=window as any,s=root.__editor.getState(),sub=s.subjects.find((x:any)=>x.id===s.cut.subjectId),dims=root.__masks.dims(sub.id),alpha=root.__masks.subjectMask({...sub,detail:false},0)
 if(!alpha)throw new Error(root.__cutSelect.useCutSelect.getState().error??'Нет маски')
 let inter=0,union=0,fp=0,area=0
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const a=alpha[Math.min(dims.h-1,Math.floor((y+.5)*dims.h/h))*dims.w+Math.min(dims.w-1,Math.floor((x+.5)*dims.w/w))]>=128,b=!!gt[y*w+x]
  inter+=+(a&&b);union+=+(a||b);fp+=+(a&&!b);area+=+a
 }
 return {iou:inter/union,fp:fp/area,area}
}
