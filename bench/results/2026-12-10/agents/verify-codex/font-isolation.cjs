const { chromium }=require('/home/skicu/parity-bench-arena/node_modules/playwright');
const { cases,widths }=require('../cases.json');
const { pathToFileURL }=require('node:url');
const fs=require('node:fs/promises');
const dest=__dirname;

async function snapshots(page,url,key,live) {
 await page.goto(url,{waitUntil:'load',timeout:45000});
 await page.evaluate(async live=>{
   if(live){
    for(const style of document.querySelectorAll('style')) {
     const sheet=style.sheet;
     if(!sheet)continue;
     for(let i=sheet.cssRules.length-1;i>=0;i--){
      const rule=sheet.cssRules[i];
      if(rule instanceof CSSFontFaceRule && /^\d+ \d+$/.test(rule.style.fontWeight))sheet.deleteRule(i);
     }
    }
    for(const f of document.fonts) if(/^\d+ \d+$/.test(f.weight))document.fonts.delete(f);
   }
   await document.fonts.ready;
   await scrollTo(0,0);
  },live);
 const styles=await page.evaluate(()=>Object.fromEntries(['body','header','h1','h2','h3','h4','strong'].map(selector=>{
  const e=document.querySelector(selector);const s=e&&getComputedStyle(e);
  return [selector,s&&Object.fromEntries(['fontFamily','fontSize','fontWeight','fontKerning','fontOpticalSizing','fontSynthesis','fontVariationSettings','fontFeatureSettings','textRendering','letterSpacing','backgroundColor','backgroundImage'].map(k=>[k,s[k]]))];
 })));
 const image=await page.screenshot({fullPage:true,animations:'disabled',caret:'hide',
  style:live?'body > .oxygen-built-with-badge { visibility: hidden !important }':''});
 await fs.writeFile(dest+'/'+key+'-font-isolation.png',image);
 return [image.toString('base64'),styles];
}
(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium'});
 try{
  const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}});
  for(const c of cases.filter(c=>['case-4559','case-098e'].includes(c.case_id))){
   const page=await context.newPage();
   const a=await snapshots(page,pathToFileURL(c.reference_html).href,c.reference_html.split('/').pop().slice(0,2),false);
   const b=await snapshots(page,c.live_url,c.case_id,true);
   const styleDiffs=Object.fromEntries(Object.keys(a[1]).map(s=>[s,Object.fromEntries(Object.keys(a[1][s]||{}).filter(k=>a[1][s][k]!==b[1][s]?.[k]).map(k=>[k,[a[1][s][k],b[1][s]?.[k]]]))]).filter(e=>Object.keys(e[1]).length));
   const diffs=await page.evaluate(async buffers=>{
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
     const regions=[];
     for(let y=0;y<h;y++){
      let row=0,left=w,right=0;
      for(let x=0;x<w;x++){
       const i=(y*a.width+x)*4,j=(y*b.width+x)*4;
       if(Math.max(Math.abs(a.pixels[i]-b.pixels[j]),Math.abs(a.pixels[i+1]-b.pixels[j+1]),Math.abs(a.pixels[i+2]-b.pixels[j+2]))>15){
        row++;left=Math.min(left,x);right=Math.max(right,x);
       }
      }
      if(row){
       const last=regions.at(-1);
       if(last&&last[1]===y-1){last[1]=y;last[2]+=row;last[3]=Math.min(last[3],left);last[4]=Math.max(last[4],right);}
       else regions.push([y,y,row,left,right]);
      }
     }
     return {size:[[a.width,a.height],[b.width,b.height]],regions};
   },[a[0],b[0]]);
   console.log(c.case_id,JSON.stringify(styleDiffs),JSON.stringify(diffs));
   await page.close();
  }
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exit(1)});
