const { chromium }=require('/home/skicu/parity-bench-arena/node_modules/playwright');
const { cases,widths }=require('../cases.json');
const { pathToFileURL }=require('node:url');
const fs=require('node:fs/promises');
const dest=__dirname;

async function snapshots(page,url,key,live) {
 await page.goto(url,{waitUntil:'load',timeout:45000});
 const data={};
 for(const width of widths) {
  await page.setViewportSize({width,height:900});
  await page.evaluate(async()=>{ await document.fonts.ready; await scrollTo(0,0); });
  const image=await page.screenshot({fullPage:true,animations:'disabled',caret:'hide',
   style:live?'body > .oxygen-built-with-badge { visibility: hidden !important }':''});
  data[width]=image.toString('base64');
  await fs.writeFile(dest+'/'+key+'-'+width+'.png',image);
 }
 await page.close();
 return data;
}

(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium'});
 try{
  const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}});
  const sources=[...new Set(cases.map(c=>c.reference_html))].map(p=>[pathToFileURL(p).href,p.split('/').pop().slice(0,2),false]);
  const jobs=[...sources,...cases.map(c=>[c.live_url,c.case_id,true])];
  const shots={};
  await Promise.all(Array.from({length:4},async()=>{
   while(jobs.length){
    const j=jobs.shift();
    shots[j[1]]=await snapshots(await context.newPage(),...j);
    console.log('captured',j[1]);
   }
  }));
  const page=await context.newPage();
  const results={};
  for(const c of cases){
   results[c.case_id]={};
   for(const width of widths){
    const buffers=[shots[c.reference_html.split('/').pop().slice(0,2)][width],shots[c.case_id][width]];
    results[c.case_id][width]=await page.evaluate(async buffers=>{
     const frames=await Promise.all(buffers.map(async b=>{
      const img=new Image();
      img.src='data:image/png;base64,'+b;
      await img.decode();
      const canvas=document.createElement('canvas');
      canvas.width=img.width;
      canvas.height=img.height;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      ctx.drawImage(img,0,0);
      return {width:img.width,height:img.height, pixels:ctx.getImageData(0,0,img.width,img.height).data};
     }));
     const [a,b]=frames;
     const w=Math.min(a.width,b.width),h=Math.min(a.height,b.height);
     const strengths=[0,0,0,0];
     const regions=[];
     let sum=0;
     for(let y=0;y<h;y++){
      let row=0;
      for(let x=0;x<w;x++){
       const i=(y*a.width+x)*4,j=(y*b.width+x)*4;
       const delta=Math.max(...[0,1,2].map(k=>Math.abs(a.pixels[i+k]-b.pixels[j+k])));
       if(delta>0)strengths[0]++;
       if(delta>2)strengths[1]++;
       if(delta>15)strengths[2]++;
       if(delta>50)strengths[3]++;
       if(delta>15)row++;
       sum+=delta;
      }
      if(row){
       const last=regions.at(-1);
       if(last&&last[1]===y-1){last[1]=y;last[2]+=row;}
       else regions.push([y,y,row]);
      }
     }
     return {size:[[a.width,a.height],[b.width,b.height]],counts:strengths,mae:sum/(w*h),regions};
    },buffers);
   }
   console.log(c.case_id,JSON.stringify(widths.map(w=>[w,results[c.case_id][w].size,results[c.case_id][w].counts,results[c.case_id][w].mae])));
  }
  await fs.writeFile(dest+'/pixels.json',JSON.stringify(results));
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exit(1)});
