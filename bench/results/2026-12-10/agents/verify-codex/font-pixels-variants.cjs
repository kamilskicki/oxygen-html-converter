const fs=require('node:fs/promises');
const { chromium }=require('/home/skicu/parity-bench-arena/node_modules/playwright');
const { cases,widths }=require('../cases.json');
(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium'});
 try{
  const p=await browser.newPage();
  for(const entry of cases.filter(c=>['case-92ed','case-3e51'].includes(c.case_id))){
   const ref=entry.reference_html.split('/').pop().slice(0,2);
   const measurements=[require('./'+ref+'.json'),require('./'+entry.case_id+'.json')];
   const topics=entry.case_id==='case-92ed'?['$84,219,400','$1,450','+$2,140,300','USD','$48,120,000','+1 (212) 555-0194']:['Kockums Hall Overbuild','Public Libraries & Galleries','Veld & Lind Architecture','14 buildings'];
   for (const w of widths) {
    const png=await Promise.all([ref,entry.case_id].map(k=>fs.readFile(__dirname+'/'+k+'-'+w+'.png','base64')));
    const rects=topics.map(t=>measurements.map(s=>s.widths[w].all.find(e=>e.own===t&&e.textRects.length)?.textRects[0]));
    const out=await p.evaluate(async ({png,rects})=>{
     const frames=await Promise.all(png.map(async b=>{
      const img=new Image();img.src='data:image/png;base64,'+b;await img.decode();
      const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
      const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(img,0,0);
      return ctx;
     }));
     return rects.map(pair=>{
      if(!pair.every(Boolean))return null;
      return frames.map((ctx,j)=>{
       const [x,y,width,h]=pair[j].map(Math.floor);
       const {data}=ctx.getImageData(x-3,y-2,width+6,h+4);
       const bg=data.slice(0,3);
       let ink=0,hits=0;
       for(let i=0;i<data.length;i+=4){
        const d=Math.max(Math.abs(bg[0]-data[i]),Math.abs(bg[1]-data[i+1]),Math.abs(bg[2]-data[i+2]));
        ink+=d;
        if(d>128)hits++;
       }
       return [ink,hits,Array.from(bg)];
      });
     });
    },{png,rects});
    console.log(entry.case_id,w,JSON.stringify(out));
   }
  }
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exit(1)});
