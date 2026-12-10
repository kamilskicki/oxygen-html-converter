const { chromium }=require('/home/skicu/parity-bench-arena/node_modules/playwright');
const { cases }=require('../cases.json');
const { pathToFileURL }=require('node:url');
const {createHash}=require('node:crypto');
(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium'});
 try{
  const c=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}});
  for(const entry of cases.filter(c=>['case-4559','case-098e'].includes(c.case_id))){
   for(const url of [pathToFileURL(entry.reference_html).href,entry.live_url]){
    const p=await c.newPage();
    const seen=[];
    p.on('response',r=>{
     const type=r.request().resourceType();
     if(type==='font')seen.push(r.body().then(b=>[r.url().split('/').at(-1),createHash('sha256').update(b).digest('hex').slice(0,12)]));
     if(type==='stylesheet'&&r.url().includes('fonts.googleapis.com'))seen.push(r.text().then(x=>[r.url(),[...x.matchAll(/font-family: (.*?);\s+font-style: (.*?);\s+font-weight: (.*?);\s+font-display: (.*?);\s+src: url\((.*?)\)/g)].map(m=>[m[1],m[3],m[5].split('/').at(-1)])]));
    });
    await p.goto(url,{waitUntil:'load'});
    const fonts=await p.evaluate(async()=>{ await document.fonts.ready;return [...document.fonts].filter(f=>f.status==='loaded').map(f=>[f.family,f.weight,f.style]);});
    console.log(url,JSON.stringify(fonts),JSON.stringify(await Promise.all(seen)));
    await p.close();
   }
  }
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exit(1)});
